# 企业级 AI Agent Platform 架构设计

## 目录

1. [背景与目标](#一背景与目标)
2. [核心设计思想](#二核心设计思想)
3. [推荐技术栈](#三推荐技术栈)
4. [系统架构图](#四系统架构图)
5. [核心模块详解](#五核心模块详解)
6. [Capability 插件协议](#六capability-插件协议)
7. [前端交互协议](#七前端交互协议)
8. [多模型路由策略](#八多模型路由策略)
9. [项目目录结构](#九项目目录结构)
10. [MVP 版本规划](#十mvp-版本规划)
11. [演进路线](#十一演进路线)
12. [最终目标](#十二最终目标)

---

## 一、背景与目标

### 1.1 当前定位

当前系统已经不仅是一个 GIS AI Agent 或 RAG 问答系统，而是正在演进为：

> **通用 AI Agent Platform（智能体平台）**

### 1.2 未来支持领域

| 领域 | 说明 |
|------|------|
| GIS / 测绘 | 空间分析、冲突检测、坐标转换 |
| 国土空间规划 | 规划审查、数据治理 |
| 知识库问答 | RAG 检索、多跳推理 |
| 审批流程 | 业务流程自动化 |
| OCR / 文档解析 | 文档智能处理 |
| 多领域业务 Agent | 可扩展至任何业务领域 |

### 1.3 平台特性要求

| 特性 | 说明 |
|------|------|
| 高内聚 | 领域逻辑内聚，不泄露到核心层 |
| 低耦合 | 核心与领域隔离，领域之间独立 |
| 插件化 | 新增领域只需实现插件协议 |
| 可扩展 | 水平扩展支持高并发 |
| 多模型 | 支持本地/云端多模型 |
| 多能力 | 支持多种 AI 能力组合 |
| 多工作流 | 支持复杂业务流程编排 |

### 1.4 架构升级路径

```
当前架构：
┌─────────────────────┐
│  LLM + Prompt + Tool │
└─────────────────────┘

目标架构：
┌─────────────────────┐
│  Agent Runtime      │
│  + Capability      │
│  + Knowledge       │
└─────────────────────┘
```

---

## 二、核心设计思想

### 2.1 Runtime 与 Capability 分离

| 层级 | 职责 | 示例 |
|------|------|------|
| **Runtime** | 状态管理、工作流、Planner、Reflection、Tool 调度 | LangGraph |
| **Capability** | 领域能力封装 | GIS、RAG、OCR、审批 |

### 2.2 Domain-Agnostic Core（领域无关核心）

核心 Runtime 不感知任何具体业务，只处理：

- Agent 生命周期管理
- Workflow 工作流编排
- State 状态管理
- Event 事件总线
- Tool Routing 工具路由
- Memory 记忆系统
- Retry 重试机制
- Reflection 反思修正

**优势**：新增领域时无需修改 Runtime，只需新增 Capability。

### 2.3 Capability Plugin（能力插件化）

每个领域都是一个独立插件：

```
┌─────────────────────────────────────────┐
│           Capability Plugins            │
├──────────┬──────────┬──────────┬──────┤
│   GIS    │   RAG    │   OCR    │ ...  │
│ Capability│Capability│Capability│      │
└──────────┴──────────┴──────────┴──────┘
```

### 2.4 Agent Runtime > ChatBot

系统目标是 **长期运行的智能任务系统**，而非简单聊天机器人。

必须具备：

| 能力 | 说明 |
|------|------|
| 状态管理 | 跨请求保持上下文 |
| Checkpoint | 任务状态持久化 |
| Retry | 失败自动重试 |
| Reflection | 结果自我反思修正 |
| Planner | 任务规划分解 |
| Execution Trace | 执行过程可追溯 |

---

## 三、推荐技术栈

| 层级 | 推荐技术 | 用途 |
|------|----------|------|
| **Runtime** | LangGraph | Agent 工作流编排 |
| **Knowledge Engine** | LlamaIndex | RAG 检索与推理 |
| **API Layer** | FastAPI | HTTP 接口 |
| **GIS 能力** | QGIS / GDAL / PostGIS | 空间数据处理 |
| **向量库** | Milvus / pgvector | 语义检索 |
| **图数据库** | Neo4j | 知识图谱 |
| **模型管理** | Ollama / LMStudio / vLLM | 本地模型部署 |
| **Embedding** | BGE / Qwen Embedding | 文本向量化 |
| **Reranker** | BGE-Reranker | 检索结果重排 |
| **状态存储** | Redis / PostgreSQL | 工作流状态 |
| **前端** | Vue3 + Vite | 用户界面 |

---

## 四、系统架构图

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              Frontend                                       │
│                         Vue / Web / App                                    │
│                      (支持 SSE 流式输出)                                    │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                              API Gateway                                    │
│                              FastAPI                                        │
│  ┌─────────────────────────────────────────────────────────────────────┐ │
│  │  POST /api/v1/agent/chat          (统一对话入口)                     │ │
│  │  GET  /api/v1/agent/capabilities  (能力列表查询)                     │ │
│  │  POST /api/v1/agent/stream        (流式对话)                         │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                        Unified Agent Runtime                                │
│                         (LangGraph Core)                                    │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐ │
│  │                     Domain-Agnostic Core                              │ │
│  │                                                                      │ │
│  │   ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐         │ │
│  │   │ Planner  │  │ Executor │  │ Reflector│  │  Memory   │         │ │
│  │   │  (规划)  │  │  (执行)  │  │  (反思)  │  │  (记忆)  │         │ │
│  │   └──────────┘  └──────────┘  └──────────┘  └──────────┘         │ │
│  │                                                                      │ │
│  │   ┌──────────────────────────────────────────────────────────┐      │ │
│  │   │           Workflow Engine (LangGraph)                     │      │ │
│  │   │           - State Management                              │      │ │
│  │   │           - Checkpoint / Retry                            │      │ │
│  │   │           - Event Bus                                      │      │ │
│  │   │           - Tool Router                                    │      │ │
│  │   │           - Observability / Trace                         │      │ │
│  │   └──────────────────────────────────────────────────────────┘      │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            Tool Bus                                         │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐ │
│  │  统一工具注册与管理                                                  │ │
│  │  跨 Capability 的工具编排                                           │ │
│  │  工具执行与结果格式化                                                │ │
│  │  工具调用路由（domain → tool）                                      │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                         Capability Layer                                    │
│                                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │
│  │     GIS      │  │     RAG      │  │     OCR      │  │   Approval   │ │
│  │  Capability  │  │  Capability  │  │  Capability  │  │  Capability  │ │
│  │              │  │              │  │              │  │              │ │
│  │ - 空间分析   │  │ - 语义检索   │  │ - 文字识别   │  │ - 流程审批   │ │
│  │ - 冲突检测   │  │ - 答案合成   │  │ - 表格提取   │  │ - 规则引擎   │ │
│  │ - 坐标转换   │  │ - 引用生成   │  │ - 版面分析   │  │ - 消息通知   │ │
│  │ - 拓扑修复   │  │ - 多跳推理   │  │              │  │              │ │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘ │
│                                                                             │
│              所有 Capability 通过 Tool Bus 注册，实现热插拔                   │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                          Knowledge Layer                                    │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐ │
│  │  LlamaIndex                                                          │ │
│  │  ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────┐      │ │
│  │  │Query Engine│ │Agentic RAG │ │ Graph RAG  │ │ Metadata   │      │ │
│  │  └────────────┘ └────────────┘ └────────────┘ └────────────┘      │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
│                                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐                   │
│  │   Milvus     │  │    Neo4j     │  │  PostgreSQL  │                   │
│  │  (向量存储)   │  │  (图存储)    │  │ (元数据存储)  │                   │
│  └──────────────┘  └──────────────┘  └──────────────┘                   │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            Tool Layer                                      │
│                                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │
│  │    QGIS      │  │    GDAL      │  │   PostGIS    │  │  GeoServer   │ │
│  │  (空间分析)   │  │ (栅格处理)   │  │ (空间数据库)  │  │  (地图服务)  │ │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘ │
│                                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │
│  │ OCR Engines  │  │ Office/PDF   │  │ Python      │  │   Custom     │ │
│  │  (文字识别)   │  │   Tools      │  │  Runtime    │  │   APIs       │ │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                            Model Layer                                      │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐ │
│  │                        Model Router                                  │ │
│  │                                                                     │ │
│  │   ┌──────────────────────────────────────────────────────────────┐ │ │
│  │   │ Local Models          │        Cloud Models                 │ │ │
│  │   │ - Qwen (9B/14B)       │        - GPT-4o                      │ │ │
│  │   │ - DeepSeek (7B/14B)  │        - Claude 3.5                 │ │ │
│  │   │ - Embedding Models    │        - 视觉模型                   │ │ │
│  │   └──────────────────────────────────────────────────────────────┘ │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 五、核心模块详解

### 5.1 LangGraph（Agent Runtime）

**职责**：

- Agent 生命周期管理
- Workflow 工作流编排
- State 状态管理
- Planner 任务规划
- Reflection 结果反思
- Retry 失败重试
- Checkpoint 状态持久化
- Tool Routing 工具路由

**定位**：`Agent Runtime OS`，而非简单的 Agent。

### 5.2 LlamaIndex（Knowledge Engine）

**职责**：

- RAG 检索增强生成
- Query Engine 查询引擎
- Agentic Retrieval 智能检索
- Graph RAG 图谱检索
- 多跳知识查询
- Metadata 检索

**定位**：`知识引擎`，而非 Runtime。

### 5.3 Tool Bus（工具总线）

**职责**：

| 功能 | 说明 |
|------|------|
| 统一注册 | 所有 Capability 的工具在此注册 |
| 路由分发 | 根据 tool_name 路由到对应 Capability |
| 执行管理 | 调用工具并处理执行结果 |
| 格式转换 | 统一输入输出格式 |
| 错误处理 | 工具执行异常统一处理 |

**接口**：

```python
class ToolBus:
    @classmethod
    def register(cls, capability: BaseCapability): ...
    
    @classmethod
    async def execute(cls, tool_name: str, arguments: dict) -> ToolResult: ...
    
    @classmethod
    def get_all_tools(cls) -> list[ToolDefinition]: ...
    
    @classmethod
    def get_tools_by_domain(cls, domain: str) -> list[ToolDefinition]: ...
```

### 5.4 Capability Layer（能力层）

**职责**：

- 领域能力封装
- Tool 注册
- Domain Logic 实现

**示例能力**：

| Capability | 提供的工具 |
|-------------|-----------|
| GIS | `check_data_ready`, `run_spatial_analysis`, `buffer_analysis`, `intersection_analysis` |
| RAG | `retrieve_knowledge`, `synthesize_answer`, `generate_citation` |
| OCR | `extract_text`, `extract_table`, `analyze_layout` |
| Approval | `submit_approval`, `check_status`, `notify_approvers` |

---

## 六、Capability 插件协议

### 6.1 插件接口定义

```python
from abc import ABC, abstractmethod
from pydantic import BaseModel
from typing import Any

class ToolDefinition(BaseModel):
    """工具定义"""
    name: str
    description: str
    parameters: dict
    domain: str

class ToolResult(BaseModel):
    """工具执行结果"""
    success: bool
    output: Any
    error: str | None = None
    metadata: dict = {}

class BaseCapability(ABC):
    """所有 Capability 必须实现的基类"""
    
    @property
    @abstractmethod
    def name(self) -> str:
        """插件唯一标识"""
        pass
    
    @property
    @abstractmethod
    def domain(self) -> str:
        """所属领域"""
        pass
    
    @property
    @abstractmethod
    def description(self) -> str:
        """插件描述"""
        pass
    
    @abstractmethod
    async def initialize(self, config: dict) -> None:
        """初始化插件"""
        pass
    
    @abstractmethod
    async def execute(self, tool_name: str, arguments: dict) -> ToolResult:
        """执行工具"""
        pass
    
    @abstractmethod
    def get_tools(self) -> list[ToolDefinition]:
        """获取该插件提供的所有工具"""
        pass
    
    async def health_check(self) -> bool:
        """健康检查"""
        return True
```

### 6.2 插件实现示例

```python
class GISCapability(BaseCapability):
    """GIS 领域能力插件"""
    
    name = "gis"
    domain = "spatial_analysis"
    description = "GIS 空间分析与数据处理能力"
    
    async def initialize(self, config: dict) -> None:
        self.qgis_path = config.get("qgis_path")
        self.postgis_url = config.get("postgis_url")
        # 初始化连接...
    
    def get_tools(self) -> list[ToolDefinition]:
        return [
            ToolDefinition(
                name="check_data_ready",
                description="检查各分类数据准备状态",
                parameters={"type": "object", "properties": {}},
                domain=self.domain,
            ),
            ToolDefinition(
                name="run_spatial_analysis",
                description="执行空间分析",
                parameters={
                    "type": "object",
                    "properties": {
                        "analysis_type": {
                            "type": "string",
                            "enum": ["intersection", "buffer", "clip"]
                        },
                        "layers": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": ["analysis_type", "layers"]
                },
                domain=self.domain,
            ),
        ]
    
    async def execute(self, tool_name: str, arguments: dict) -> ToolResult:
        if tool_name == "check_data_ready":
            return await self.check_data_ready(arguments)
        elif tool_name == "run_spatial_analysis":
            return await self.run_spatial_analysis(arguments)
        return ToolResult(success=False, error=f"Unknown tool: {tool_name}")
```

### 6.3 插件注册

```python
# 在应用启动时注册所有插件
from app.agent.capabilities import GISCapability, RAGCapability, OCRCapability

ToolBus.register(GISCapability())
ToolBus.register(RAGCapability())
ToolBus.register(OCRCapability())

# 新增领域只需：
ToolBus.register(NewDomainCapability())
# 无需修改任何核心代码
```

---

## 七、前端交互协议

### 7.1 通信模式

| 模式 | 适用场景 | 说明 |
|------|----------|------|
| **REST API** | 简单查询、快速响应 | 同步请求 |
| **Server-Sent Events (SSE)** | Agent 流式输出 | 推荐，单向流，简单可靠 |
| **WebSocket** | 双向实时通信 | 需要复杂交互时使用 |

**推荐使用 SSE**，适合 Agent 场景。

### 7.2 请求格式

```json
POST /api/v1/agent/chat
{
    "message": "对城镇空间和农业空间做全交叉检测",
    "session_id": "sess_abc123",
    "context": {
        "current_data": {"urban_space": true, "agricultural_space": true}
    },
    "capabilities": ["gis", "rag"],
    "stream": true
}
```

### 7.3 响应格式（SSE）

```json
// 事件: message
event: message
data: {"type": "chunk", "content": "正在检查数据准备状态..."}

// 事件: tool_call
event: tool_call
data: {
    "type": "tool_call",
    "tool": "check_data_ready",
    "arguments": {}
}

// 事件: tool_result
event: tool_result
data: {
    "type": "tool_result",
    "tool": "check_data_ready",
    "result": {"categories": {...}}
}

// 事件: done
event: done
data: {
    "type": "done",
    "summary": "检测完成，发现 3 处冲突..."
}
```

### 7.4 错误响应

```json
{
    "error": true,
    "code": "TOOL_EXECUTION_FAILED",
    "message": "空间分析执行失败",
    "details": {
        "tool": "run_spatial_analysis",
        "reason": "图层文件不存在"
    }
}
```

---

## 八、多模型路由策略

### 8.1 路由原则

```
┌─────────────────────────────────────────────────────────────┐
│                    Intent Analysis                          │
│              (使用快速轻量模型，如 Qwen3.5-4B)              │
└─────────────────────────────────────────────────────────────┘
                              │
          ┌───────────────────┼───────────────────┐
          ▼                   ▼                   ▼
    ┌──────────┐       ┌──────────┐       ┌──────────┐
    │  GIS 任务 │       │ RAG 检索  │       │ 复杂推理  │
    │(本地 9B) │       │(本地 Embed)│       │(云端 GPT) │
    └──────────┘       └──────────┘       └──────────┘
```

### 8.2 模型分配策略

| 任务类型 | 推荐模型 | 原因 |
|----------|----------|------|
| 意图分析 | 本地轻量模型 (4B) | 低延迟、快速响应 |
| GIS 工具调用 | 本地模型 (9B) | 低延迟、数据隐私 |
| RAG 检索 | 本地 Embedding | 成本效益 |
| 复杂规划/反思 | 云端模型 (GPT-4o) | 能力强 |
| 知识问答 | 云端模型 (GPT-4o) | 回答质量 |
| 简单对话 | 本地模型 (9B) | 成本低 |

### 8.3 模型配置

```python
class ModelConfig(BaseModel):
    name: str
    provider: str  # "lmstudio", "openai", "anthropic"
    base_url: str
    api_key: str | None = None
    model: str
    capability: str | None = None  # 限定用于某 capability

MODEL_ROUTING = {
    "intent": ModelConfig(name="qwen-4b", provider="lmstudio", ...),
    "gis": ModelConfig(name="qwen-9b", provider="lmstudio", ...),
    "rag": ModelConfig(name="bge-large", provider="lmstudio", ...),
    "planning": ModelConfig(name="gpt-4o", provider="openai", ...),
}

def get_model_for_task(task_type: str) -> ModelConfig:
    return MODEL_ROUTING.get(task_type, MODEL_ROUTING["default"])
```

---

## 九、项目目录结构

```
backend/
├── app/
│   │
│   ├── agent/                              # 统一 Agent 框架
│   │   ├── __init__.py
│   │   │
│   │   ├── core/                          # 领域无关核心
│   │   │   ├── __init__.py
│   │   │   ├── agent.py                   # Agent 入口
│   │   │   ├── planner.py                 # 任务规划器
│   │   │   ├── executor.py                # 执行引擎
│   │   │   ├── reflector.py               # 反思器
│   │   │   ├── memory.py                  # 记忆系统
│   │   │   ├── tool_bus.py                # 工具总线
│   │   │   └── state.py                   # 状态管理
│   │   │
│   │   ├── runtime/                       # LangGraph Runtime
│   │   │   ├── __init__.py
│   │   │   ├── graph.py                   # LangGraph 定义
│   │   │   ├── nodes.py                   # 节点定义
│   │   │   └── edges.py                   # 边定义
│   │   │
│   │   ├── capabilities/                   # 能力插件
│   │   │   ├── __init__.py
│   │   │   ├── base.py                    # 插件基类
│   │   │   ├── registry.py                # 插件注册表
│   │   │   │
│   │   │   ├── gis/                       # GIS 领域
│   │   │   │   ├── __init__.py
│   │   │   │   ├── capability.py
│   │   │   │   ├── tools.py
│   │   │   │   └── runtime.py
│   │   │   │
│   │   │   ├── rag/                       # RAG 领域
│   │   │   │   ├── __init__.py
│   │   │   │   ├── capability.py
│   │   │   │   ├── tools.py
│   │   │   │   ├── indexer.py
│   │   │   │   └── synthesizer.py
│   │   │   │
│   │   │   ├── ocr/                       # OCR 领域
│   │   │   │   ├── __init__.py
│   │   │   │   └── capability.py
│   │   │   │
│   │   │   └── _template/                  # 新领域模板
│   │   │       ├── __init__.py
│   │   │       └── capability.py
│   │   │
│   │   ├── models/                        # 数据模型
│   │   │   ├── __init__.py
│   │   │   ├── request.py                # 请求模型
│   │   │   ├── response.py               # 响应模型
│   │   │   └── events.py                 # 事件模型
│   │   │
│   │   └── bootstrap.py                   # 启动初始化
│   │
│   ├── api/                               # API 层
│   │   ├── __init__.py
│   │   ├── agent.py                      # Agent 接口
│   │   ├── capabilities.py               # 能力管理
│   │   └── health.py                     # 健康检查
│   │
│   └── core/
│       ├── __init__.py
│       ├── config.py                      # 配置
│       ├── database.py                    # 数据库
│       └── llm_adapter.py                 # LLM 适配器
│
frontend/
├── src/
│   ├── api/
│   │   └── agent.ts                      # Agent API 调用
│   ├── components/
│   │   └── agent/
│   │       ├── ChatInput.vue
│   │       ├── ChatMessage.vue
│   │       └── StreamingResponse.vue
│   └── views/
│       └── AgentView.vue                  # Agent 对话页面
│
docs/
├── architecture.md                         # 本文档
└── capability-guide.md                     # 插件开发指南
```

---

## 十、MVP 版本规划

### 10.1 MVP 范围

第一阶段只实现最小可用版本，验证核心架构：

```
MVP = LangGraph Runtime + Tool Bus + 1个 Capability(GIS) + 基础 Memory
```

### 10.2 MVP 功能清单

| 模块 | 功能 | 说明 |
|------|------|------|
| **LangGraph Runtime** | 状态管理 | AgentState 定义 |
| | 工作流 | Planner → Executor → Reflector |
| | 循环控制 | 最大迭代次数限制 |
| **Tool Bus** | 工具注册 | 统一注册接口 |
| | 工具执行 | 同步/异步执行 |
| | 路由分发 | domain → tool 路由 |
| **GIS Capability** | check_data_ready | 检查数据状态 |
| | run_spatial_analysis | 空间分析 |
| | export_report | 导出报告 |
| **Memory** | 会话历史 | 简单内存存储 |
| **API** | /chat | 统一对话接口 |
| | /capabilities | 能力列表查询 |

### 10.3 MVP 不包含

- 流式输出 (SSE)
- 长期记忆
- 多模型路由
- 复杂反思机制
- 多 Capability 协作

---

## 十一、演进路线

### 第一阶段：核心框架

**目标**：建立 Agent Runtime 基础

**交付物**：

```
- [ ] LangGraph Runtime 搭建
- [ ] Tool Bus 实现
- [ ] 标准 Function Calling 格式
- [ ] State 管理机制
- [ ] 1 个 Capability (GIS)
- [ ] 基础 Memory
```

### 第二阶段：知识增强

**目标**：接入 LlamaIndex，增强 RAG 能力

**交付物**：

```
- [ ] LlamaIndex 集成
- [ ] Agentic RAG 实现
- [ ] Metadata Retrieval
- [ ] 1 个 Capability (RAG)
- [ ] 流式输出 (SSE)
```

### 第三阶段：高级能力

**目标**：实现高级功能和 Multi-Agent

**交付物**：

```
- [ ] Graph RAG
- [ ] Knowledge Graph 构建
- [ ] Multi-Agent 协作
- [ ] Event-Driven Runtime
- [ ] 多模型智能路由
- [ ] 长期记忆系统
```

---

## 十二、最终目标

### 12.1 平台定位

> **企业级 AI Agent Platform**

### 12.2 核心能力

| 能力 | 说明 |
|------|------|
| 多领域能力 | GIS、RAG、OCR、审批等 |
| Workflow | 复杂业务流程编排 |
| Runtime | 统一的 Agent 运行时 |
| Knowledge | 知识检索与推理 |
| Tool System | 统一的工具调用体系 |
| Capability Plugin | 插件化扩展 |
| 长任务执行 | 支持长时间运行的任务 |
| 智能规划与反思 | 任务分解与自我修正 |

### 12.3 价值主张

```
不是：
┌─────────────────┐
│  聊天机器人      │
│  (ChatBot)      │
└─────────────────┘

而是：
┌─────────────────────────────────────────┐
│                                         │
│      Enterprise AI Agent Platform       │
│                                         │
│   ┌─────────┐  ┌─────────┐  ┌───────┐ │
│   │ Workflow │  │Capability│  │ RAG   │ │
│   │ Engine  │  │ Plugin  │  │ Engine │ │
│   └─────────┘  └─────────┘  └───────┘ │
│                                         │
└─────────────────────────────────────────┘
```

---

## 附录

### A. 旧数据复用策略

| 数据类型 | 当前状态 | 未来用途 |
|----------|----------|----------|
| 清洗后的文档 | ✅ 可用 | 继续作为知识来源 |
| Chunk | ✅ 可用 | 作为 RAG Recall 层 |
| Embedding | ✅ 可用 | 继续用于语义检索 |
| Metadata | ✅ 可用 | 逐步补充完善 |

**结论**：不是推翻重做，而是从"文本切片"升级为"知识组织"。

### B. 为什么不能只做传统 RAG

| 传统 RAG | 问题 | Agentic RAG |
|----------|------|-------------|
| 检索 → 回答 | 无推理 | Planner → 推理 → 再检索 → 汇总 |
| Chunk 碎片化 | 信息丢失 | 结构化检索 + 知识图谱 |
| 无状态 | 无上下文 | 多轮对话状态保持 |
| 单跳查询 | 复杂问题无法回答 | 多跳推理查询 |

### C. 相关资源

- [LangGraph 文档](https://langchain-ai.github.io/langgraph/)
- [LlamaIndex 文档](https://docs.llamaindex.ai/)
- [LangChain Tools](https://python.langchain.com/docs/concepts/tools/)
