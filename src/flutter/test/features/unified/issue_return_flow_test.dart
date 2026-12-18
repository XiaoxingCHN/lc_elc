import 'package:flutter_test/flutter_test.dart';
import 'package:lab_inventory_client/features/unified/models/detail_models.dart';
import 'package:lab_inventory_client/features/unified/models/inventory.dart';
import 'package:lab_inventory_client/features/unified/providers/inventory_providers.dart';
import 'package:lab_inventory_client/services/lab_api_client.dart';
import 'package:lab_inventory_client/models/lab_api_exception.dart';

import 'support/fake_lab_api.dart';

/// 领料 / 归还 (issue / return) rules.
///
/// The user's final decision is enforced here: the borrower is a SYSTEM ACCOUNT
/// chosen from `bootstrap.borrowers`, an ordinary operator may only issue to
/// their own account, the actor is never sent by the client, an issue cannot
/// exceed a bag, and a return cannot exceed the original line's outstanding
/// quantity.
void main() {
  late FakeLabApi api;
  late List<String> revisions;
  late List<String> keys;

  setUp(() {
    api = FakeLabApi();
    revisions = <String>[];
    keys = <String>['key-1', 'key-2', 'key-3'];
  });

  String nextKey() => keys.removeAt(0);

  group('borrower selection', () {
    InventoryBootstrap bootstrapWith({
      required bool canIssueForOthers,
      List<Map<String, dynamic>> borrowers = const <Map<String, dynamic>>[],
    }) {
      return InventoryBootstrap.fromJson(<String, dynamic>{
        'borrowers': borrowers,
        'permissions': <String, dynamic>{
          if (canIssueForOthers) 'can_issue_for_others': true,
          'uid': 7,
        },
      });
    }

    test('an ordinary operator may only issue to their own account', () {
      final bootstrap = bootstrapWith(
        canIssueForOthers: false,
        borrowers: <Map<String, dynamic>>[
          <String, dynamic>{'id': 7, 'name': '小王', 'login': 'wang'},
          <String, dynamic>{'id': 8, 'name': '小李', 'login': 'li'},
        ],
      );

      final selectable = bootstrap.selectableBorrowers(currentUid: 7);
      expect(selectable.map((borrower) => borrower.id), <int>[7]);
      expect(bootstrap.selfBorrower(currentUid: 7)?.id, 7);
    });

    test('an inventory manager may issue for others, from the server list', () {
      final bootstrap = bootstrapWith(
        canIssueForOthers: true,
        borrowers: <Map<String, dynamic>>[
          <String, dynamic>{'id': 7, 'name': '小王'},
          <String, dynamic>{'id': 8, 'name': '小李'},
        ],
      );

      expect(bootstrap.selectableBorrowers(currentUid: 7).length, 2);
    });

    test(
      'a missing permission flag is treated as "no proxy issue" (safe default)',
      () {
        final bootstrap = InventoryBootstrap.fromJson(<String, dynamic>{
          'borrowers': <Map<String, dynamic>>[
            <String, dynamic>{'id': 7, 'name': '小王'},
            <String, dynamic>{'id': 8, 'name': '小李'},
          ],
          'permissions': <String, dynamic>{},
        });

        expect(bootstrap.permissions.known, isFalse);
        expect(bootstrap.canIssueForOthers, isFalse);
        expect(
          bootstrap.selectableBorrowers(currentUid: 7).map((b) => b.id),
          <int>[7],
        );
      },
    );

    test('no self account and no proxy right means no selectable borrower', () {
      final bootstrap = bootstrapWith(
        canIssueForOthers: false,
        borrowers: <Map<String, dynamic>>[
          <String, dynamic>{'id': 8, 'name': '小李'},
        ],
      );

      expect(bootstrap.selfBorrower(currentUid: 7), isNull);
      expect(bootstrap.selectableBorrowers(currentUid: 7), isEmpty);
    });
  });

  group('issue', () {
    IssueController buildIssueController() => IssueController(
      api: api.client,
      newRequestKey: nextKey,
      onInventoryChanged: revisions.add,
    );

    LabBag bag({int id = 11, double quantity = 10}) =>
        LabBag.fromJson(<String, dynamic>{
          'id': id,
          'trace_code': 'TRACE-$id',
          'quantity': quantity,
          'location_code': 'K000001',
        });

    test('a borrower is required: no borrower means no server call', () async {
      final controller = buildIssueController();
      controller.setItem(itemKey: 'lcsc:C1');
      controller.addBag(bag());
      controller.updateQuantity(11, '5');
      controller.setProjectId(9, name: '项目A');

      expect(await controller.submit(), isFalse);
      expect(controller.state.error, contains('领用人'));
      expect(api.calls, isEmpty);
    });

    test(
      'a project selection is required: free text is not accepted',
      () async {
        final controller = buildIssueController();
        controller.addBag(bag());
        controller.updateQuantity(11, '5');
        controller.setBorrower(7);

        expect(await controller.submit(), isFalse);
        expect(controller.state.error, contains('请选择项目'));
        expect(api.calls, isEmpty);
      },
    );

    test(
      'a quantity above the bag content is refused before the request',
      () async {
        final controller = buildIssueController();
        controller.addBag(bag(quantity: 4));
        controller.updateQuantity(11, '5');
        controller.setBorrower(7);
        controller.setProjectId(9, name: '项目A');

        expect(await controller.submit(), isFalse);
        expect(controller.state.error, contains('只有'));
        expect(api.calls, isEmpty);
      },
    );

    test(
      'a valid issue sends borrower, project and one line per bag',
      () async {
        api.answerWith(<String, Map<String, dynamic>>{
          LabApiRoutes.inventoryIssue: <String, dynamic>{
            'inventory_revision': 'rev-5',
          },
        });

        final controller = buildIssueController();
        controller.setItem(itemKey: 'lcsc:C1', itemName: '10uF');
        controller.addBag(bag(id: 11, quantity: 10));
        controller.addBag(bag(id: 12, quantity: 2));
        controller.updateQuantity(11, '4');
        controller.updateQuantity(12, '2');
        controller.setBorrower(7);
        controller.setProjectId(9, name: '项目A');

        expect(await controller.submit(), isTrue);
        expect(controller.state.succeeded, isTrue);
        expect(revisions, <String>['rev-5']);

        final params = api.onlyParams(LabApiRoutes.inventoryIssue);
        expect(params['borrower_id'], 7);
        expect(params['project'], '项目A');
        expect(
          params['project_id'],
          9,
          reason: 'a ledger project must be charged by id',
        );
        expect(params['request_key'], 'key-1');
        expect(params['lines'], <Map<String, dynamic>>[
          <String, dynamic>{'bag_id': 11, 'quantity': 4.0},
          <String, dynamic>{'bag_id': 12, 'quantity': 2.0},
        ]);
        // The client never claims to BE the borrower or the actor.
        expect(params.containsKey('actor'), isFalse);
        expect(params.containsKey('actor_id'), isFalse);
      },
    );

    test(
      'the temporary fallback sends the label without a project_id',
      () async {
        api.answerWith(<String, Map<String, dynamic>>{
          LabApiRoutes.inventoryIssue: <String, dynamic>{
            'inventory_revision': 'rev-5',
          },
        });

        final controller = buildIssueController();
        controller.addBag(bag(id: 11, quantity: 10));
        controller.updateQuantity(11, '4');
        controller.setBorrower(7);
        controller.selectTemporaryProject();

        expect(controller.state.projectId, isNull);
        expect(controller.state.isTemporaryProject, isTrue);
        expect(await controller.submit(), isTrue);

        final params = api.onlyParams(LabApiRoutes.inventoryIssue);
        expect(params['project'], IssueFormState.temporaryProject);
        expect(
          params.containsKey('project_id'),
          isFalse,
          reason: '临时/个人消耗 is not a ledger project',
        );
      },
    );

    test('a failed issue keeps the same key and the chosen lines', () async {
      var failFirst = true;
      api.onCall = (path, params) async {
        if (failFirst) {
          failFirst = false;
          throw businessFailure('NETWORK_ERROR', '无法连接服务器，请检查网络后重试。');
        }
        return <String, dynamic>{'inventory_revision': 'rev-6'};
      };

      final controller = buildIssueController();
      controller.addBag(bag());
      controller.updateQuantity(11, '3');
      controller.setBorrower(7);
      controller.setProjectId(9, name: '项目A');

      expect(await controller.submit(), isFalse);
      expect(controller.state.requestKey, 'key-1');
      expect(controller.state.lines.single.quantityText, '3');
      expect(controller.state.borrowerId, 7);
      expect(controller.state.project, '项目A');

      expect(await controller.submit(), isTrue);
      final calls = api.callsFor(LabApiRoutes.inventoryIssue);
      expect(calls[0].params['request_key'], calls[1].params['request_key']);
    });

    test('the same bag cannot be added twice', () {
      final controller = buildIssueController();
      controller.addBag(bag());
      controller.addBag(bag());
      expect(controller.state.lines.length, 1);
    });

    test('selecting a bag pre-fills the whole available quantity', () {
      final controller = buildIssueController();
      controller.addBag(
        LabBag.fromJson(<String, dynamic>{
          'id': 11,
          'trace_code': 'TRACE-11',
          'quantity': 10,
          'available_quantity': 7,
          'location_code': 'K000001',
        }),
      );

      final line = controller.state.lines.single;
      expect(line.available, 7);
      expect(line.quantityText, '7');
    });

    test('整袋 restores the full available quantity after a partial edit', () {
      final controller = buildIssueController();
      controller.addBag(bag(quantity: 4));
      controller.updateQuantity(11, '1');
      controller.setWholeBag(11);
      expect(controller.state.lines.single.quantityText, '4');
    });

    test('a whole bag is submitted as whole_bag without a quantity', () async {
      api.answerWith(<String, Map<String, dynamic>>{
        LabApiRoutes.inventoryIssue: <String, dynamic>{
          'inventory_revision': 'rev-9',
        },
      });

      final controller = buildIssueController();
      controller.setItem(itemKey: 'lcsc:C1');
      controller.addBag(
        LabBag.fromJson(<String, dynamic>{
          'id': 11,
          'trace_code': 'TRACE-11',
          'quantity': 7,
          'available_quantity': 5,
        }),
      );
      controller.setBorrower(7);
      controller.setProjectId(9, name: '项目A');

      expect(await controller.submit(), isTrue);
      final params = api.onlyParams(LabApiRoutes.inventoryIssue);
      expect(params['lines'], <Map<String, dynamic>>[
        <String, dynamic>{'bag_id': 11, 'whole_bag': true},
      ]);
    });

    test(
      'a whole bag with zero available is refused before the request',
      () async {
        final controller = buildIssueController();
        controller.addBag(bag(quantity: 0));
        controller.setBorrower(7);
        controller.setProjectId(9, name: '项目A');

        expect(await controller.submit(), isFalse);
        expect(controller.state.error, contains('实时可用为 0'));
        expect(api.calls, isEmpty);
      },
    );
  });

  group('return', () {
    ReturnController buildReturnController() => ReturnController(
      api: api.client,
      newRequestKey: nextKey,
      onInventoryChanged: revisions.add,
    );

    test(
      'loads the flat issue payload and exposes the outstanding quantity',
      () async {
        api.answerWith(<String, Map<String, dynamic>>{
          LabApiRoutes.inventoryIssues: <String, dynamic>{
            'issues': <Map<String, dynamic>>[
              <String, dynamic>{
                'issue_line_id': 21,
                'bag_id': 11,
                'trace_code': 'TRACE-11',
                'outstanding_quantity': 4,
                'quantity': 10,
                'returned_quantity': 6,
                'borrower_id': 7,
                'project': '项目A',
              },
            ],
          },
        });

        final controller = buildReturnController();
        await controller.loadIssues();

        expect(controller.state.issuesError, isNull);
        final issue = controller.state.issues.single;
        expect(issue.lines.single.id, 21);
        expect(issue.lines.single.outstanding, 4);
        expect(
          api.onlyParams(LabApiRoutes.inventoryIssues)['outstanding_only'],
          true,
        );
      },
    );

    test('scanning a bag selects the unique outstanding line and pre-fills quantity', () async {
      api.onCall = (path, params) async {
        if (path == LabApiRoutes.inventoryResolveCode) {
          return <String, dynamic>{
            'kind': 'bag',
            'raw': params['raw'],
            'item_key': 'lcsc:C1',
            'bag': <String, dynamic>{
              'id': 11,
              'trace_code': 'TRACE-11',
              'item_key': 'lcsc:C1',
            },
          };
        }
        if (path == LabApiRoutes.inventoryIssues) {
          return <String, dynamic>{
            'issues': <Map<String, dynamic>>[
              <String, dynamic>{
                'issue_line_id': 21,
                'issue_id': 900,
                'bag_id': 11,
                'trace_code': 'TRACE-11',
                'item_key': 'lcsc:C1',
                'item_name': '10k 电阻',
                'outstanding_quantity': 4,
                'quantity': 10,
                'returned_quantity': 6,
                'project': '项目A',
              },
            ],
          };
        }
        throw StateError('unexpected call to $path');
      };

      final controller = buildReturnController();
      await controller.scanCode('LABB:TRACE-11');

      expect(controller.state.scanning, isFalse);
      expect(controller.state.scanError, isNull);
      expect(controller.state.scanNotice, contains('TRACE-11'));
      expect(controller.state.selectedLine?.id, 21);
      expect(controller.state.quantityText, '4');
      expect(api.onlyParams(LabApiRoutes.inventoryIssues)['query'], 'TRACE-11');
      expect(api.countFor(LabApiRoutes.inventoryReturn), 0);
    });

    test(
      'a bag with several outstanding lines lists matches instead of guessing',
      () async {
        api.onCall = (path, params) async {
          if (path == LabApiRoutes.inventoryResolveCode) {
            return <String, dynamic>{
              'kind': 'bag',
              'raw': params['raw'],
              'item_key': 'lcsc:C1',
              'bag': <String, dynamic>{
                'id': 11,
                'trace_code': 'TRACE-11',
                'item_key': 'lcsc:C1',
              },
            };
          }
          if (path == LabApiRoutes.inventoryIssues) {
            return <String, dynamic>{
              'issues': <Map<String, dynamic>>[
                <String, dynamic>{
                  'issue_line_id': 21,
                  'issue_id': 900,
                  'bag_id': 11,
                  'trace_code': 'TRACE-11',
                  'item_key': 'lcsc:C1',
                  'outstanding_quantity': 4,
                  'project': '项目A',
                },
                <String, dynamic>{
                  'issue_line_id': 22,
                  'issue_id': 901,
                  'bag_id': 11,
                  'trace_code': 'TRACE-11',
                  'item_key': 'lcsc:C1',
                  'outstanding_quantity': 2,
                  'project': '项目B',
                },
              ],
            };
          }
          throw StateError('unexpected call to $path');
        };

        final controller = buildReturnController();
        await controller.scanCode('LABB:TRACE-11');

        expect(controller.state.scanMatches.length, 2);
        expect(controller.state.selectedLine, isNull);
        expect(controller.state.quantityText, isEmpty);
        expect(controller.state.scanNotice, contains('2 条'));
        expect(api.countFor(LabApiRoutes.inventoryReturn), 0);
      },
    );

    test(
      'scanning a C code matches the outstanding line by item key',
      () async {
        api.onCall = (path, params) async {
          if (path == LabApiRoutes.inventoryResolveCode) {
            return <String, dynamic>{
              'kind': 'catalog',
              'raw': params['raw'],
              'item_key': 'lcsc:C123',
            };
          }
          if (path == LabApiRoutes.inventoryIssues) {
            return <String, dynamic>{
              'issues': <Map<String, dynamic>>[
                <String, dynamic>{
                  'issue_line_id': 31,
                  'issue_id': 910,
                  'bag_id': 31,
                  'trace_code': 'TRACE-31',
                  'item_key': 'lcsc:C123',
                  'outstanding_quantity': 3,
                  'project': '项目A',
                },
                <String, dynamic>{
                  'issue_line_id': 32,
                  'issue_id': 911,
                  'bag_id': 32,
                  'trace_code': 'TRACE-32',
                  'item_key': 'lcsc:C999',
                  'outstanding_quantity': 5,
                  'project': '项目B',
                },
              ],
            };
          }
          throw StateError('unexpected call to $path');
        };

        final controller = buildReturnController();
        await controller.scanCode('C123');

        expect(controller.state.selectedLine?.id, 31);
        expect(controller.state.quantityText, '3');
        expect(api.onlyParams(LabApiRoutes.inventoryIssues)['query'], '');
        expect(controller.state.scanError, isNull);
      },
    );

    test(
      'a bag scan with no outstanding record reports it instead of writing',
      () async {
        api.onCall = (path, params) async {
          if (path == LabApiRoutes.inventoryResolveCode) {
            return <String, dynamic>{
              'kind': 'bag',
              'raw': params['raw'],
              'item_key': 'lcsc:C1',
              'bag': <String, dynamic>{
                'id': 11,
                'trace_code': 'TRACE-11',
                'item_key': 'lcsc:C1',
              },
            };
          }
          if (path == LabApiRoutes.inventoryIssues) {
            if (params['query'] == 'TRACE-11') {
              return <String, dynamic>{'issues': <dynamic>[]};
            }
            return <String, dynamic>{
              'issues': <Map<String, dynamic>>[
                <String, dynamic>{
                  'issue_line_id': 41,
                  'issue_id': 920,
                  'bag_id': 41,
                  'trace_code': 'TRACE-41',
                  'item_key': 'lcsc:C1',
                  'outstanding_quantity': 2,
                },
              ],
            };
          }
          throw StateError('unexpected call to $path');
        };

        final controller = buildReturnController();
        await controller.scanCode('LABB:TRACE-11');

        expect(controller.state.scanError, contains('没有找到'));
        expect(controller.state.scanMatches, isEmpty);
        expect(api.countFor(LabApiRoutes.inventoryReturn), 0);
      },
    );

    test(
      'a rejected scan reports the server message and keeps no write',
      () async {
        api.onCall = (path, params) async {
          throw businessFailure('VALIDATION_ERROR', '无法识别扫码内容。');
        };

        final controller = buildReturnController();
        await controller.scanCode('not-a-code');

        expect(controller.state.scanning, isFalse);
        expect(controller.state.scanError, '无法识别扫码内容。');
        expect(api.countFor(LabApiRoutes.inventoryReturn), 0);
      },
    );

    test(
      'selecting a line pre-fills its outstanding quantity for confirmation',
      () async {
        final controller = buildReturnController();
        controller.selectLine(
          IssueLineRecord.fromJson(<String, dynamic>{
            'issue_line_id': 21,
            'bag_id': 11,
            'trace_code': 'TRACE-11',
            'outstanding_quantity': 4,
          }),
        );

        expect(controller.state.canSubmit, isTrue);
        expect(controller.state.quantityText, '4');
      },
    );

    test(
      'a quantity above the outstanding balance is refused before the request',
      () async {
        final controller = buildReturnController();
        controller.selectLine(
          IssueLineRecord.fromJson(<String, dynamic>{
            'issue_line_id': 21,
            'bag_id': 11,
            'outstanding_quantity': 4,
          }),
        );
        controller.setQuantity('5');

        expect(await controller.submit(), isFalse);
        expect(controller.state.error, contains('不能超过尚未归还数量'));
        expect(api.countFor(LabApiRoutes.inventoryReturn), 0);
      },
    );

    test('a valid return targets the original issue line and reports the remainder', () async {
      api.answerWith(<String, Map<String, dynamic>>{
        LabApiRoutes.inventoryReturn: <String, dynamic>{
          'outstanding_quantity': 2,
          'inventory_revision': 'rev-7',
        },
        LabApiRoutes.inventoryIssues: <String, dynamic>{'issues': <dynamic>[]},
      });

      final controller = buildReturnController();
      controller.selectLine(
        IssueLineRecord.fromJson(<String, dynamic>{
          'issue_line_id': 21,
          'bag_id': 11,
          'trace_code': 'TRACE-11',
          'outstanding_quantity': 4,
        }),
      );
      controller.setQuantity('2');

      expect(await controller.submit(), isTrue);
      expect(controller.state.notice, contains('尚未归还 2'));
      expect(revisions, contains('rev-7'));

      final params = api.onlyParams(LabApiRoutes.inventoryReturn);
      expect(params['issue_line_id'], 21);
      expect(params['quantity'], 2.0);
      expect(params['request_key'], 'key-1');
    });

    test('a failed return keeps the same key for the retry', () async {
      api.onCall = (path, params) async {
        throw businessFailure('NETWORK_ERROR', '无法连接服务器。');
      };

      final controller = buildReturnController();
      controller.selectLine(
        IssueLineRecord.fromJson(<String, dynamic>{
          'issue_line_id': 21,
          'outstanding_quantity': 4,
        }),
      );
      controller.setQuantity('2');

      await controller.submit();
      await controller.submit();

      final calls = api.callsFor(LabApiRoutes.inventoryReturn);
      expect(calls.length, 2);
      expect(calls[0].params['request_key'], calls[1].params['request_key']);
      expect(
        controller.state.quantityText,
        '2',
        reason: 'a failure must not clear the quantity',
      );
    });

    test(
      'an issue-list failure is reported, not shown as "nothing to return"',
      () async {
        api.onCall = (path, params) async =>
            throw businessFailure('ACCESS_DENIED', '当前账号没有查看领料记录的权限。');

        final controller = buildReturnController();
        await controller.loadIssues();

        expect(controller.state.issues, isEmpty);
        expect(controller.state.issuesError, '当前账号没有查看领料记录的权限。');
        expect(controller.state.loadingIssues, isFalse);
      },
    );
  });

  test('describeLabError surfaces the server Chinese message verbatim', () {
    expect(
      describeLabError(const LabApiException(code: 'X', message: '数量必须是正数。')),
      '数量必须是正数。',
    );
  });
}
