import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../widgets/lab_ui.dart';
import '../../unified/models/project.dart';
import '../../unified/providers/project_providers.dart';
import '../../unified/widgets/status_banner.dart';
import '../../unified/widgets/status_views.dart';
import '../warehouse_routes.dart';

/// 项目中心: browses visible lab projects with search, pull-to-refresh, and
/// read-only offline cache support.
class ProjectsScreen extends ConsumerStatefulWidget {
  const ProjectsScreen({super.key});

  @override
  ConsumerState<ProjectsScreen> createState() => _ProjectsScreenState();
}

class _ProjectsScreenState extends ConsumerState<ProjectsScreen> {
  final TextEditingController _search = TextEditingController();
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_maybeLoadMore);
  }

  @override
  void dispose() {
    _search.dispose();
    _scroll.removeListener(_maybeLoadMore);
    _scroll.dispose();
    super.dispose();
  }

  void _maybeLoadMore() {
    if (!_scroll.hasClients) return;
    if (_scroll.position.extentAfter > 320) return;
    final state = ref.read(projectsListProvider);
    if (state.hasMore && !state.loadingMore && !state.loading) {
      ref.read(projectsListProvider.notifier).loadMore();
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(projectsListProvider);
    final notifier = ref.read(projectsListProvider.notifier);
    final palette = GlassTokens.ofContext(context).palette;

    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: LabAppBar(
        title: const Text('项目'),
        actions: <Widget>[
          IconButton(
            key: const ValueKey('projects-refresh'),
            tooltip: '刷新',
            onPressed: notifier.refresh,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: Column(
        children: <Widget>[
          if (state.fromCache)
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 10, 16, 0),
              child: StatusBanner(
                tone: StatusTone.warning,
                dense: true,
                message: '当前为离线只读缓存项目列表（不可新增或修改）。',
              ),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            child: TextField(
              key: const ValueKey('projects-search'),
              controller: _search,
              textInputAction: TextInputAction.search,
              onSubmitted: notifier.setQuery,
              onChanged: (value) {
                if (value.isEmpty && state.query.isNotEmpty) {
                  notifier.setQuery('');
                } else {
                  setState(() {});
                }
              },
              decoration: InputDecoration(
                isDense: true,
                hintText: '搜索项目名称、说明或负责人',
                prefixIcon: const Icon(Icons.search, size: 20),
                suffixIcon: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: <Widget>[
                    if (_search.text.isNotEmpty)
                      IconButton(
                        tooltip: '清除',
                        onPressed: () {
                          _search.clear();
                          notifier.setQuery('');
                        },
                        icon: const Icon(Icons.close, size: 18),
                      ),
                    IconButton(
                      key: const ValueKey('projects-search-submit'),
                      tooltip: '搜索',
                      onPressed: () => notifier.setQuery(_search.text),
                      icon: Icon(
                        Icons.arrow_forward,
                        size: 18,
                        color: palette.accentInk,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: notifier.refresh,
              child: _buildBody(context, state, notifier),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBody(
    BuildContext context,
    ProjectsListState state,
    ProjectsListNotifier notifier,
  ) {
    if (state.loading && state.projects.isEmpty) {
      return const LoadingView(label: '正在加载项目列表…');
    }
    if (state.error != null && state.projects.isEmpty) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(24),
        children: <Widget>[
          ErrorView(
            message: state.error!,
            code: state.errorCode,
            onRetry: notifier.refresh,
          ),
        ],
      );
    }
    if (state.isEmpty) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(24),
        children: <Widget>[
          EmptyView(
            title: state.query.isEmpty ? '还没有可见项目' : '没有匹配的项目',
            subtitle: state.query.isEmpty
                ? '可在网页端或嘉立创 EDA 插件创建项目并关联子板与 iBOM。'
                : '换个关键词试试，或清空搜索查看全部项目。',
            icon: Icons.folder_open_outlined,
          ),
        ],
      );
    }

    return ListView.separated(
      controller: _scroll,
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      itemCount: state.projects.length + (state.hasMore ? 1 : 0),
      separatorBuilder: (_, __) => const SizedBox(height: 10),
      itemBuilder: (context, index) {
        if (index >= state.projects.length) {
          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Center(
              child: state.loadingMore
                  ? const CircularProgressIndicator()
                  : TextButton(
                      onPressed: notifier.loadMore,
                      child: const Text('加载更多项目'),
                    ),
            ),
          );
        }
        final project = state.projects[index];
        return _ProjectCard(
          key: ValueKey('project-card-${project.id}'),
          project: project,
          onTap: () => context.push(WarehouseRoutes.projectDetail(project.id)),
        );
      },
    );
  }
}

class _ProjectCard extends StatelessWidget {
  const _ProjectCard({
    super.key,
    required this.project,
    required this.onTap,
  });

  final LabProject project;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final palette = GlassTokens.ofContext(context).palette;

    return Semantics(
      button: true,
      label: project.name,
      child: InkWell(
        borderRadius: BorderRadius.circular(22),
        onTap: onTap,
        child: GlassPanel(
          child: Row(
            children: <Widget>[
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: palette.accentSoft,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(
                  Icons.developer_board,
                  size: 22,
                  color: palette.accentInk,
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      project.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: palette.text,
                      ),
                    ),
                    if (project.description.isNotEmpty) ...<Widget>[
                      const SizedBox(height: 3),
                      Text(
                        project.description,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: palette.muted,
                        ),
                      ),
                    ],
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      children: <Widget>[
                        _MetaTag(
                          label: '计划 ${project.plannedSets} 套',
                          color: palette.accentInk,
                        ),
                        _MetaTag(
                          label: '子板 ${project.boardCount}',
                          color: palette.textSoft,
                        ),
                        if (project.bomCount > 0)
                          _MetaTag(
                            label: 'BOM ${project.bomCount}',
                            color: palette.muted,
                          ),
                        if (project.ownerName.isNotEmpty)
                          _MetaTag(
                            label: '负责人 ${project.ownerName}',
                            color: palette.muted,
                          ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Icon(Icons.chevron_right, color: palette.muted),
            ],
          ),
        ),
      ),
    );
  }
}

class _MetaTag extends StatelessWidget {
  const _MetaTag({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final palette = GlassTokens.ofContext(context).palette;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: palette.backdropSoft,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: palette.hairline, width: 0.5),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(color: color),
      ),
    );
  }
}
