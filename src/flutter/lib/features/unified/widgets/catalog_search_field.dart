import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/catalog_query.dart';
import '../providers/catalog_providers.dart';

/// The search box that sits above the card grid.
///
/// **Why it exists.** `FilterPanel` has always had a search field, but
/// `FilterPanel` is only ever built inside a Drawer, so the page itself had no
/// search affordance at all: the operator had to open the drawer to type. The
/// operator's 2026-12-06 sketch draws the box above the grid, so this puts the
/// same box where the operator is already looking.
///
/// **It is not a second query.** Both fields write the one
/// [catalogQueryProvider]; this one debounces and applies exactly as
/// `filter_panel.dart:74-85` does, so whichever box the operator types in, the
/// other shows the same term. See [_CatalogSearchFieldState.initState] for the
/// one-way sync that keeps them from fighting.
class CatalogSearchField extends ConsumerStatefulWidget {
  const CatalogSearchField({super.key});

  @override
  ConsumerState<CatalogSearchField> createState() =>
      _CatalogSearchFieldState();
}

class _CatalogSearchFieldState extends ConsumerState<CatalogSearchField> {
  late final TextEditingController _search;
  Timer? _debounce;

  /// Same as the drawer field, so the two boxes behave identically.
  static const Duration debounce = Duration(milliseconds: 450);

  @override
  void initState() {
    super.initState();
    _search = TextEditingController(text: ref.read(catalogQueryProvider).text);

    // Mirror an EXTERNAL change of the query into the visible text.
    //
    // The guard is one-way on purpose. `FilterPanel` does the same thing
    // (`filter_panel.dart:54-60`): it only reacts when the query text became
    // EMPTY, never while the operator is typing. Without that asymmetry the two
    // fields would fight - each one writing the other's text back and forth on
    // every keystroke, moving the caret and dropping characters.
    ref.listenManual<CatalogQuery>(catalogQueryProvider, (previous, next) {
      if (next.text == _search.text) return;
      if (next.text.isEmpty) {
        _debounce?.cancel();
        _search.text = '';
      }
    });

    // A deep link (`/catalog?query=C225521`) is applied by the screen in a
    // POST-FRAME callback, so it lands after this controller was seeded and the
    // listener above will not see it as an "emptied" query. Seeding once more
    // after the first frame picks it up - the field must show the term whose
    // results are on screen, or the operator cannot tell what they are looking
    // at. Done in a callback, not by listening for non-empty changes: a
    // non-empty listener would fight the operator's own typing.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final seeded = ref.read(catalogQueryProvider).text;
      if (seeded.isEmpty || seeded == _search.text) return;
      _search.text = seeded;
      setState(() {});
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _apply(String value) {
    ref
        .read(catalogProvider.notifier)
        .updateQuery(ref.read(catalogQueryProvider).copyWith(text: value));
  }

  void _onChanged(String value) {
    _debounce?.cancel();
    _debounce = Timer(debounce, () {
      if (!mounted) return;
      _apply(value);
    });
  }

  void _submitNow(String value) {
    _debounce?.cancel();
    _apply(value);
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
      child: TextField(
        controller: _search,
        textInputAction: TextInputAction.search,
        onChanged: _onChanged,
        onSubmitted: _submitNow,
        decoration: InputDecoration(
          isDense: true,
          // `labelText` would float above the box and push the grid down; the
          // sketch draws a bare box with a placeholder inside it.
          hintText: 'C 编号 / 型号 / 名称 / 品牌 / 参数',
          prefixIcon: const Icon(Icons.search),
          suffixIcon: _search.text.isEmpty
              ? null
              : IconButton(
                  tooltip: '清空搜索',
                  icon: const Icon(Icons.clear),
                  onPressed: () {
                    _search.clear();
                    _submitNow('');
                    setState(() {});
                  },
                ),
        ),
      ),
    );
  }
}
