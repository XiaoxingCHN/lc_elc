import 'package:flutter/material.dart';

import '../../../widgets/lab_ui.dart';

/// 项目: the fourth tray tab, not built yet.
///
/// The operator asked for this tab to bring in the 嘉立创 interactive BOM
/// (交互式 BOM), and said 「项目界面暂时不做」 for now - so this screen exists to
/// make the tab honest rather than to fake a feature. It states what is coming
/// and nothing else.
///
/// What it deliberately does NOT do:
///   * no buttons - a control that silently does nothing is worse than no
///     control, because the operator cannot tell it apart from a broken one;
///   * no operation entries - those six live at the top of 器件库, and a second
///     copy here would be the removed 作业 tab returning through the side door;
///   * no "敬请期待" marketing copy - this is an internal tool, so it says which
///     feature is pending, in the operator's own words.
class ProjectPlaceholderScreen extends StatelessWidget {
  const ProjectPlaceholderScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Scaffold(
      // Same as every other shell-branch screen: the shell paints the backdrop,
      // so a branch must not paint its own.
      backgroundColor: Colors.transparent,
      appBar: LabAppBar(title: const Text('项目')),
      body: Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Text(
                '项目功能开发中',
                textAlign: TextAlign.center,
                style: theme.textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                  color: theme.colorScheme.onSurface,
                ),
              ),
              const SizedBox(height: 10),
              Text(
                '这一格将引入嘉立创交互式 BOM，按项目查看整板器件。',
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
