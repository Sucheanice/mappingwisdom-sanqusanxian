# QGIS 调用说明

## 一、当前实现方式

### 1.1 架构概述

项目采用 **AI Agent + 预定义工具调用** 的架构，属于 Function Calling 的一种变体，**不是让AI去生成QGIS代码**。

```
用户消息 → AI模型 → 解析意图 → 调用预定义工具 → 后端执行QGIS操作 → 返回结果 → AI组织回复
```

### 1.2 核心特点

1. **AI不直接调用QGIS** - AI只负责理解用户意图，决定调用哪个工具
2. **工具是硬编码的固定集合** - 在系统提示词中明确定义
3. **QGIS操作封装在后端** - AI调用抽象操作，后端负责读取Shapefile、执行空间分析、处理结果

### 1.3 系统提示词中的工具定义

```python
AGENT_SYSTEM_PROMPT = """你是一个国土空间规划智能分析助手...

可用工具：
1. check_data_ready — 检查哪些分类已上传数据。无参数。
2. run_full_cross_detect — 对所有已上传分类执行两两相交全交叉冲突检测。无参数。
3. run_pair_analysis — 分析两个特定分类。参数: {"source": "分类key", "target": "分类key", "algorithm": "intersection"}
4. get_analysis_results — 获取当前分析结果文件列表。无参数。
5. export_report — 导出分析报告。无参数。
6. clear_uploaded_data — 清除所有已上传数据和分析结果。无参数。
"""
```

## 二、build_qgis_code() 实现的功能

当前只实现了 **7 种** task_type，远未覆盖 QGIS Processing 框架的 500+ 种算法：

| task_type | QGIS 算法 | 功能 |
|-----------|-----------|------|
| `buffer` | `native:buffer` | 缓冲分析 |
| `clip` | `native:clip` | 裁剪 |
| `intersection` | `native:intersection` | 相交 |
| `union` | `native:union` | 合并 |
| `dissolve` | `native:dissolve` | 融合 |
| `buffer_intersection` | buffer + reproject + intersection | 缓冲+求交组合 |
| `spatial_join` | `native:joinattributesbylocation` | 空间连接 |

扩展方式：在 `build_qgis_code()` 中添加对应的 `elif task_type == "xxx":` 代码块。

## 三、PROMPT 使用位置

项目中共有 **3 处** PROMPT：

| 位置 | 用途 | 内容特点 |
|------|------|----------|
| `qgisai.py:2051` (`AGENT_SYSTEM_PROMPT`) | AI Agent 智能对话 | 定义6个工具 + 领域规则 |
| `ai.py:28` | 通用问答助手 | 简单的一句话角色定义 |
| `ai.py:83` | 报告自动生成 | 结构化报告转自然语言叙述 |

## 四、当前模式 vs CLI 模式

### 4.1 当前模式：API / 后端调用

```
用户 → AI模型 → 解析意图 → 调用后端函数 → 后端调用QGIS → 返回结果
```

### 4.2 CLI 模式：命令行工具调用

```
用户 → AI模型 → 解析意图 → 执行命令行 → 命令行调用QGIS → 返回结果
```

### 4.3 两种模式对比

| 维度 | API模式（当前） | CLI模式 |
|------|----------------|---------|
| 通用性 | 需要为每个工具写专门的API | 所有CLI工具统一调用 |
| 扩展性 | 新功能需要改后端代码 | 新CLI工具自动可用 |
| 隔离性 | 共享进程，有状态 | 独立进程，无状态 |
| 可观测性 | 需要日志埋点 | stdout/stderr 直接返回 |
| AI感知 | AI不知道底层能力边界 | AI通过 `--help` 自我发现 |
| 错误处理 | 需要代码级异常捕获 | exit code + stderr 标准化 |
| LLM能力要求 | 只需"工具调用"能力 | 需要"工具发现"能力 |
| 上下文长度 | 一次性读文档，后续直接用 | 每次对话都要查询工具 |
| Token消耗 | 低 | 高 |

### 4.4 CLI模式的核心优势：让AI"自举"

```bash
# AI 可以先查询工具能力
qgis_processing --list-algorithms
qgis_processing buffer --help

# 然后动态构造命令
qgis_processing intersection input.shp overlay.shp -o output.shp
```

## 五、关于"文档预封装"的讨论

讨论中提到的"文档预封装"思路：

- 动态查询CLI：AI需要先查询工具能力，再理解如何调用
- 文档预封装（当前方案）：工具说明在system prompt里，AI直接使用

**文档预封装**比动态查询更高效：
- AI只需理解业务逻辑，不需要理解命令行语法
- 参数错误概率低
- 适合固定场景

但如果使用CLI模式，文档可能是这样的：

```markdown
## qgis_processing CLI 工具

### 用法
qgis_processing <command> [options]

### 可用命令
- list-algorithms     列出所有可用算法
- buffer             创建缓冲分析
- intersection       空间相交
- clip               裁剪
...

### 示例
qgis_processing buffer input.shp -d 100 -o output.shp
```

## 六、当前方案定位

**当前方案是临时的**，后续可能会迁移到 CLI 模式。

### 当前方案适合的场景
- 稳定可靠，适合固定场景
- 错误处理精细
- 适合三区三线这种垂直领域

### CLI模式适合的场景
- 工具不确定的开放场景
- 需要AI自主探索能力
- 工具经常变化的场景

### 迁移到CLI模式时真正值得做的
1. **丰富工具列表** - 扩展 `build_qgis_code()` 支持更多算法
2. **优化 prompt** - 让AI更准确地理解用户意图
3. **添加参数校验** - 让工具调用更健壮
4. **准备CLI工具文档** - 封装好工具说明，供未来AI查询使用

## 七、文件位置

- 主要实现：`backend/app/api/routes/qgisai.py`
- 辅助脚本：`backend/scripts/qgis_processing.py`
- 通用AI：`backend/app/api/routes/ai.py`
