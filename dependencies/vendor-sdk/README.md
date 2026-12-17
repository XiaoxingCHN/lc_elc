# 厂商 SDK 原始包

本目录集中存放本机精臣接入包，ZIP 由 Git 忽略。复原工具和校验值见[依赖登记](../../maintenance/registry/payloads.json)。

| 资料 | 用途 |
| --- | --- |
| `Android-4.1.1-20261117.zip` | [Android 构建输入来源](../../src/flutter/android/app/libs/README.md) |
| `CPP-4.0.6_release_20251114.zip` | [Windows x64 直打运行时来源](../../src/flutter/windows/niimbot/README.md) |
| `C#-4.0.6_release_20260325.zip`、`web-4.2.1_20260902.zip` | 保留的接入参考包，当前构建未引用 |

Windows 执行 `python tools/restore_niimbot_runtime.py` 从默认位置恢复，使用 `--zip` 可指定其他位置。
