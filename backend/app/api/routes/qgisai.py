import os
import platform
import subprocess
import json
import asyncio
import zipfile
from io import BytesIO
from pathlib import Path
from typing import Any, Optional, Dict
from fastapi import APIRouter, HTTPException, BackgroundTasks, Query, Body
from fastapi.responses import FileResponse, StreamingResponse, Response
from pydantic import BaseModel
import logging
import re
import httpx

from app.core.config import settings
from app.core.database import (
    init_db, insert_analysis_run, insert_pair_result,
    insert_export_record, get_latest_run, get_export_history as db_get_export_history,
)

# 配置日志
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def safe_decode(data: bytes) -> str:
    """安全解码字节流，先尝试 UTF-8，失败则用 GBK"""
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode("gbk", errors="replace")


def sanitize_str(s: str) -> str:
    """移除 surrogate 字符，避免 JSON 编码失败"""
    return s.encode("utf-8", errors="replace").decode("utf-8")


router = APIRouter()



def get_qgis_install_path():
    """获取QGIS安装路径（跨平台，自动检测）"""
    system = platform.system()

    if system == "Windows":
        # Windows: 常见 QGIS 安装路径，按版本从新到旧排序
        possible_paths = [
            r"E:\Program Files\QGIS 3.44.9",
            r"E:\Program Files\QGIS 3.40.0",
            r"C:\Program Files\QGIS 3.44.9",
            r"C:\Program Files\QGIS 3.40.0",
            r"C:\Program Files\QGIS 3.34.0",
            r"C:\Program Files\QGIS 3.28.0",
            r"C:\Program Files\QGIS 3.22.0",
            r"C:\Program Files (x86)\QGIS 3.34.0",
            r"C:\OSGeo4W64\apps\qgis",
            r"C:\OSGeo4W\apps\qgis",
        ]
        for path in possible_paths:
            if os.path.exists(path):
                logger.info(f"[qgis] 找到 QGIS 安装路径: {path}")
                return path
        # 如果都没找到，返回第一个作为默认值（代码会进一步验证）
        logger.warning(f"[qgis] 未找到任何 QGIS 安装路径，使用默认值")
        return r"E:\Program Files\QGIS 3.44.9"

    elif system == "Linux":
        # Linux常见路径
        possible_paths = [
            "/usr",
            "/opt/qgis",
            "/usr/local/qgis",
            "/home/qgis"
        ]
        for path in possible_paths:
            if os.path.exists(path):
                logger.info(f"[qgis] 找到 QGIS 安装路径: {path}")
                return path
        return "/usr"  # 默认值

    elif system == "Darwin":  # macOS
        return "/Applications/QGIS.app/Contents/MacOS"

    else:
        return "/usr"  # 默认值

# 优先使用环境变量，但如果路径无效则自动检测
_env_path = os.getenv("QGIS_INSTALL_PATH")
if _env_path and Path(_env_path).exists():
    QGIS_INSTALL_PATH = _env_path
    logger.info(f"[qgis] 使用环境变量配置的 QGIS 路径: {QGIS_INSTALL_PATH}")
else:
    # 自动检测有效的 QGIS 安装路径
    QGIS_INSTALL_PATH = get_qgis_install_path()
    logger.info(f"[qgis] 自动检测到 QGIS 路径: {QGIS_INSTALL_PATH}")

# 空间分析结果输出目录
OUTPUTS_DIR = Path(os.getenv("OUTPUTS_DIR", "outputs"))
OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
EXPORTS_DIR = Path(os.getenv("EXPORTS_DIR", "exports"))
EXPORTS_DIR.mkdir(parents=True, exist_ok=True)

init_db()


def build_qgis_code():
    """构建 QGIS 内联处理代码（扁平结构，避免脚本文件 segfault）"""
    system = platform.system()

    if system == "Windows":
        python_path = os.path.join(QGIS_INSTALL_PATH, "apps", "qgis-ltr", "python")
        plugins_path = os.path.join(python_path, "plugins")
    else:
        # Linux/Docker: QGIS 官方镜像中 processing 模块在 /usr/share/qgis/python/plugins
        # 需要同时包含多个路径以确保找到所有模块
        python_path = "/usr/share/qgis/python:/usr/lib/python3/dist-packages"
        plugins_path = "/usr/share/qgis/python/plugins:/usr/lib/qgis/plugins"

    qgis_base = QGIS_INSTALL_PATH.replace("\\", "/")
    return f'''
import sys, os, json

python_path = r"{python_path}"
plugins_path = r"{plugins_path}"
configured_base = r"{qgis_base}"

# 自动检测 QGIS prefix path（与诊断脚本保持一致）
qgis_base = configured_base
for candidate in ['/usr', '/opt/qgis', '/usr/local/qgis']:
    lib_dir = os.path.join(candidate, 'lib')
    try:
        if os.path.isdir(lib_dir) and any(f.startswith('libqgis') for f in os.listdir(lib_dir) if os.path.isfile(os.path.join(lib_dir, f))):
            qgis_base = candidate
            break
    except OSError:
        continue

# 处理多路径（Linux/Docker 中可能用冒号分隔）
for p in python_path.split(":"):
    p = p.strip()
    if p and p not in sys.path:
        sys.path.insert(0, p)
for p in plugins_path.split(":"):
    p = p.strip()
    if p and p not in sys.path:
        sys.path.insert(0, p)

from qgis.core import QgsApplication, QgsProcessingContext, QgsProcessingFeedback
from processing.core.Processing import Processing
from qgis import processing

qgs = QgsApplication([], False)
qgs.setPrefixPath(qgis_base, True)
qgs.initQgis()
Processing.initialize()

context = QgsProcessingContext()
feedback = QgsProcessingFeedback()

try:
    task_params = json.loads(sys.stdin.buffer.read().decode('utf-8'))
    task_type = task_params.get("task_type", "")

    if task_type == "buffer":
        # 先投影到 EPSG:3857（米单位），做缓冲，再投影回 EPSG:4326
        input_layer = task_params.get("input_layer")
        distance = task_params.get("distance", 100)
        output_path = task_params.get("output_path")
        
        # 投影到 EPSG:3857
        reprojected = processing.run("native:reprojectlayer", {{
            'INPUT': input_layer,
            'TARGET_CRS': 'EPSG:3857',
            'OUTPUT': 'memory:'
        }}, context=context, feedback=feedback)
        
        # 在 EPSG:3857 上做缓冲（单位是米）
        buffered = processing.run("native:buffer", {{
            'INPUT': reprojected['OUTPUT'],
            'DISTANCE': distance,
            'SEGMENTS': 10,
            'OUTPUT': 'memory:'
        }}, context=context, feedback=feedback)
        
        # 投影回 EPSG:4326
        result = processing.run("native:reprojectlayer", {{
            'INPUT': buffered['OUTPUT'],
            'TARGET_CRS': 'EPSG:4326',
            'OUTPUT': output_path
        }}, context=context, feedback=feedback)
    elif task_type == "clip":
        result = processing.run("native:clip", {{
            'INPUT': task_params.get("input_layer"),
            'OVERLAY': task_params.get("overlay_layer"),
            'OUTPUT': task_params.get("output_path")
        }}, context=context, feedback=feedback)
    elif task_type == "intersection":
        result = processing.run("native:intersection", {{
            'INPUT': task_params.get("input_layer"),
            'OVERLAY': task_params.get("overlay_layer"),
            'OUTPUT': task_params.get("output_path")
        }}, context=context, feedback=feedback)
    elif task_type == "union":
        result = processing.run("native:union", {{
            'INPUT': task_params.get("input_layer"),
            'OVERLAY': task_params.get("overlay_layer"),
            'OUTPUT': task_params.get("output_path")
        }}, context=context, feedback=feedback)
    elif task_type == "dissolve":
        result = processing.run("native:dissolve", {{
            'INPUT': task_params.get("input_layer"),
            'FIELD': task_params.get("field"),
            'OUTPUT': task_params.get("output_path")
        }}, context=context, feedback=feedback)
    elif task_type == "buffer_intersection":
        # 双图层缓冲分析：先 buffer，再与目标图层求交
        input_layer = task_params.get("input_layer")
        overlay_layer = task_params.get("overlay_layer")
        distance = task_params.get("distance", 100)
        output_path = task_params.get("output_path")

        # 投影到 EPSG:3857（米单位）
        reprojected_input = processing.run("native:reprojectlayer", {{
            'INPUT': input_layer,
            'TARGET_CRS': 'EPSG:3857',
            'OUTPUT': 'memory:'
        }}, context=context, feedback=feedback)

        reprojected_overlay = processing.run("native:reprojectlayer", {{
            'INPUT': overlay_layer,
            'TARGET_CRS': 'EPSG:3857',
            'OUTPUT': 'memory:'
        }}, context=context, feedback=feedback)

        # 在 EPSG:3857 上做缓冲
        buffered = processing.run("native:buffer", {{
            'INPUT': reprojected_input['OUTPUT'],
            'DISTANCE': distance,
            'SEGMENTS': 10,
            'OUTPUT': 'memory:'
        }}, context=context, feedback=feedback)

        # 与目标图层求交
        intersected = processing.run("native:intersection", {{
            'INPUT': buffered['OUTPUT'],
            'OVERLAY': reprojected_overlay['OUTPUT'],
            'OUTPUT': 'memory:'
        }}, context=context, feedback=feedback)

        # 投影回 EPSG:4326
        result = processing.run("native:reprojectlayer", {{
            'INPUT': intersected['OUTPUT'],
            'TARGET_CRS': 'EPSG:4326',
            'OUTPUT': output_path
        }}, context=context, feedback=feedback)
    elif task_type == "spatial_join":
        pred_map = {{'intersects': 0, 'contains': 1, 'equals': 2, 'touches': 3, 'overlaps': 4, 'within': 5, 'crosses': 6}}
        pred_val = pred_map.get(task_params.get("predicate", "intersects"), 0)
        result = processing.run("native:joinattributesbylocation", {{
            'INPUT': task_params.get("input_layer"),
            'JOIN': task_params.get("overlay_layer"),  # 与前端参数名一致
            'PREDICATE': [pred_val],
            'OUTPUT': task_params.get("output_path")
        }}, context=context, feedback=feedback)
    else:
        raise ValueError(f"Unsupported task type: {{task_type}}")

    print(json.dumps({{"success": True, "result": result, "message": "OK"}}))
except Exception as e:
    print(json.dumps({{"success": False, "error": str(e), "message": "FAILED"}}))
finally:
    QgsApplication.exitQgis()
'''


class QgisRunRequest(BaseModel):
    """QGIS 运行请求模型"""
    task_type: str  # 任务类型: buffer, clip, intersection, union, dissolve, spatial_join 等
    parameters: Dict[str, Any]  # 任务参数
    input_layers: Optional[list[str]] = None  # 输入图层文件路径
    output_path: Optional[str] = None  # 输出文件路径
    callback_url: Optional[str] = None  # 回调URL，用于异步处理完成后的通知


class QgisRunResponse(BaseModel):
    """QGIS 运行响应模型"""
    task_id: str
    status: str  # pending, running, completed, failed
    message: str
    result: Optional[Dict[str, Any]] = None
    error: Optional[str] = None


# 任务状态存储（内存中，生产环境建议使用 Redis 或数据库）
task_status = {}


def get_qgis_python():
    """获取 QGIS 子进程 Python 解释器路径（跨平台）"""
    system = platform.system()

    if system == "Windows":
        candidates = [
            Path(QGIS_INSTALL_PATH) / "apps" / "Python312" / "python.exe",
            Path(QGIS_INSTALL_PATH) / "bin" / "python.exe",
            Path(QGIS_INSTALL_PATH) / "apps" / "Python39" / "python.exe",
        ]
        for p in candidates:
            if p.exists():
                logger.info(f"[qgis] 找到 QGIS Python: {p}")
                return str(p)
        logger.warning(f"[qgis] 未找到 QGIS Python，使用默认: {candidates[0]}")
        return str(candidates[0])

    elif system == "Linux":
        # Ubuntu/Debian: python3-qgis 绑定到系统 python3
        if Path("/usr/bin/python3").exists():
            return "/usr/bin/python3"
        return "python3"

    else:  # macOS / others
        return "python3"


def get_qgis_env():
    """获取 QGIS 子进程所需的环境变量（跨平台）"""
    env = os.environ.copy()
    system = platform.system()

    if system == "Windows":
        path_sep = ";"
        qgis_bin_path = str(Path(QGIS_INSTALL_PATH) / "bin")
        qgis_python_path = f"{QGIS_INSTALL_PATH}/apps/qgis-ltr/python"
        qgis_plugins_path = f"{QGIS_INSTALL_PATH}/apps/qgis-ltr/plugins"
        env['PATH'] = f"{qgis_bin_path}{path_sep}{env.get('PATH', '')}"
        env['PYTHONPATH'] = f"{qgis_python_path}{path_sep}{env.get('PYTHONPATH', '')}"
        env['QGIS_PLUGIN_PATH'] = qgis_plugins_path
        env['QT_QPA_PLATFORM'] = "offscreen"

    elif system == "Linux":
        path_sep = ":"
        qgis_python_paths = "/usr/share/qgis/python:/usr/lib/python3/dist-packages"
        qgis_plugin_paths = "/usr/share/qgis/python/plugins:/usr/lib/qgis/plugins:/usr/lib/qgis"
        env['PYTHONPATH'] = f"{qgis_python_paths}{path_sep}{env.get('PYTHONPATH', '')}"
        env['QT_QPA_PLATFORM'] = "offscreen"
        env['XDG_RUNTIME_DIR'] = "/tmp/runtime-root"
        env['QGIS_PREFIX_PATH'] = "/usr"
        env['GDAL_DATA'] = "/usr/share/gdal"
        env['PROJ_LIB'] = "/usr/share/proj"
        existing_plugin = env.get('QGIS_PLUGIN_PATH', '')
        env['QGIS_PLUGIN_PATH'] = (
            f"{qgis_plugin_paths}{path_sep}{existing_plugin}"
            if existing_plugin else qgis_plugin_paths
        )

    return env


async def _execute_qgis(task_params: Dict[str, Any]) -> Dict[str, Any]:
    """通过 stdin 传参，-c 内联代码执行 QGIS 处理"""
    qgis_python = get_qgis_python()
    code = build_qgis_code()
    task_params_json = json.dumps(task_params, ensure_ascii=False)

    env = get_qgis_env()

    process = await asyncio.create_subprocess_exec(
        qgis_python, "-c", code,
        env=env,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE
    )

    stdout, stderr = await process.communicate(input=task_params_json.encode('utf-8'))

    stdout_str = safe_decode(stdout).strip()
    stderr_str = safe_decode(stderr).strip()

    if stderr_str:
        logger.warning(f"QGIS stderr: {sanitize_str(stderr_str)}")

    try:
        result = json.loads(stdout_str)
    except json.JSONDecodeError:
        return {
            "success": False,
            "error": sanitize_str(f"无法解析 QGIS 输出 (code={process.returncode}): {stdout_str[:500]}"),
            "message": "解析失败"
        }

    if not result.get("success"):
        result["error"] = sanitize_str(result.get("error", ""))
        result["message"] = sanitize_str(f"QGIS处理失败: {result.get('error', '未知错误')}")

    output_path_str = task_params.get("output_path", "")
    if output_path_str and result.get("success"):
        output_path = Path(output_path_str)
        if not output_path.exists():
            return {
                "success": False,
                "error": f"QGIS 处理完成但输出文件未生成: {output_path_str}",
                "message": "输出文件未生成"
            }
        try:
            import geopandas as gpd
            gdf = gpd.read_file(output_path_str)
            feature_count = len(gdf)
            logger.info(f"[qgis] 输出验证通过: {output_path.name}, {feature_count} 要素, {len(gdf.columns)} 字段")
            # 将 feature_count 添加到返回结果中
            result["feature_count"] = feature_count
        except Exception as e:
            logger.warning(f"[qgis] 输出文件无法读取，清理损坏文件: {output_path_str}: {e}")
            for f in output_path.parent.glob(f"{output_path.stem}.*"):
                try:
                    f.unlink()
                except Exception:
                    pass
            return {
                "success": False,
                "error": f"输出文件验证失败，已清理: {str(e)[:200]}",
                "message": "输出文件验证失败"
            }

    return result


async def run_qgis_task(task_id: str, task_params: Dict[str, Any]):
    """异步执行 QGIS 任务"""
    try:
        task_status[task_id] = {
            "status": "running",
            "message": "正在执行空间分析...",
            "start_time": asyncio.get_event_loop().time()
        }

        result = await _execute_qgis(task_params)

        if result.get("success"):
            task_status[task_id] = {
                "status": "completed",
                "message": "空间分析完成",
                "result": result.get("result"),
                "end_time": asyncio.get_event_loop().time()
            }
        else:
            task_status[task_id] = {
                "status": "failed",
                "error": result.get("error", "未知错误"),
                "end_time": asyncio.get_event_loop().time()
            }

        callback_url = task_params.get("callback_url")
        if callback_url:
            await send_callback_notification(callback_url, task_id, task_status[task_id])

    except Exception as e:
        logger.error(f"QGIS 任务执行失败: {str(e)}")
        task_status[task_id] = {
            "status": "failed",
            "error": f"任务执行异常: {str(e)}",
            "end_time": asyncio.get_event_loop().time()
        }


async def send_callback_notification(callback_url: str, task_id: str, task_result: Dict[str, Any]):
    """发送回调通知"""
    try:
        async with httpx.AsyncClient() as client:
            payload = {
                "task_id": task_id,
                "status": task_result["status"],
                "message": task_result["message"],
                "result": task_result.get("result"),
                "error": task_result.get("error")
            }
            await client.post(callback_url, json=payload, timeout=30.0)
    except Exception as e:
        logger.error(f"发送回调通知失败: {str(e)}")


@router.post("/run", response_model=QgisRunResponse)
async def run_qgis_analysis(
    request: QgisRunRequest,
    background_tasks: BackgroundTasks
):
    """执行 QGIS 空间分析任务"""
    try:
        # 生成任务ID
        import uuid
        task_id = str(uuid.uuid4())

        # 构建任务参数
        task_params = {
            "task_type": request.task_type,
            **request.parameters
        }

        if request.input_layers:
            task_params["input_layers"] = request.input_layers
        if request.output_path:
            task_params["output_path"] = request.output_path
        if request.callback_url:
            task_params["callback_url"] = request.callback_url

        # 初始化任务状态
        task_status[task_id] = {
            "status": "pending",
            "message": "任务已提交，等待执行...",
            "task_params": task_params
        }

        # 添加后台任务
        background_tasks.add_task(run_qgis_task, task_id, task_params)

        return QgisRunResponse(
            task_id=task_id,
            status="pending",
            message="任务已提交，正在排队执行..."
        )

    except Exception as e:
        logger.error(f"创建 QGIS 任务失败: {str(e)}")
        raise HTTPException(status_code=500, detail=f"任务创建失败: {str(e)}")


@router.get("/status/{task_id}")
async def get_task_status(task_id: str):
    """获取任务执行状态"""
    if task_id not in task_status:
        raise HTTPException(status_code=404, detail="任务不存在")

    status = task_status[task_id]
    return {
        "task_id": task_id,
        "status": status["status"],
        "message": status["message"],
        "result": status.get("result"),
        "error": status.get("error"),
        "start_time": status.get("start_time"),
        "end_time": status.get("end_time")
    }


@router.get("/algorithms")
async def list_available_algorithms():
    """列出可用的 QGIS 处理算法"""
    # 这里返回一些常用的空间分析算法
    algorithms = {
        "buffer": {
            "name": "缓冲区分析",
            "description": "为几何要素创建缓冲区（单图层）",
            "parameters": {
                "input_layer": "输入图层路径",
                "distance": "缓冲距离(米)",
                "output_path": "输出路径"
            }
        },
        "buffer_intersection": {
            "name": "缓冲叠加分析",
            "description": "对源图层做缓冲区后与目标图层求交（双图层）",
            "parameters": {
                "input_layer": "源图层路径（将进行缓冲）",
                "overlay_layer": "目标图层路径（与缓冲区求交）",
                "distance": "缓冲距离(米)",
                "output_path": "输出路径"
            }
        },
        "clip": {
            "name": "裁剪分析",
            "description": "使用一个图层裁剪另一个图层",
            "parameters": {
                "input_layer": "输入图层路径",
                "overlay_layer": "覆盖图层路径",
                "output_path": "输出路径"
            }
        },
        "intersection": {
            "name": "相交分析",
            "description": "计算两个图层的相交部分",
            "parameters": {
                "input_layer": "输入图层路径",
                "overlay_layer": "覆盖图层路径",
                "output_path": "输出路径"
            }
        },
        "union": {
            "name": "合并分析",
            "description": "合并两个图层",
            "parameters": {
                "input_layer": "输入图层路径",
                "overlay_layer": "覆盖图层路径",
                "output_path": "输出路径"
            }
        },
        "dissolve": {
            "name": "融合分析",
            "description": "根据字段融合要素",
            "parameters": {
                "input_layer": "输入图层路径",
                "field": "融合字段",
                "output_path": "输出路径"
            }
        },
        "spatial_join": {
            "name": "空间连接",
            "description": "根据空间关系连接属性",
            "parameters": {
                "input_layer": "输入图层路径",
                "join_layer": "连接图层路径",
                "predicate": "空间谓词(intersects, contains, within等)",
                "output_path": "输出路径"
            }
        }
    }

    return {
        "algorithms": algorithms,
        "total_count": len(algorithms)
    }


@router.post("/run-sync")
async def run_qgis_analysis_sync(request: QgisRunRequest):
    """同步执行 QGIS 空间分析任务（适用于简单任务）"""
    try:
        # 对于简单的同步任务，直接调用
        task_params = {
            "task_type": request.task_type,
            **request.parameters
        }

        if request.input_layers:
            task_params["input_layers"] = request.input_layers
        if request.output_path:
            task_params["output_path"] = request.output_path
        if "output_path" not in task_params:
            from datetime import datetime
            ts = datetime.now().strftime("%Y%m%d_%H%M%S")
            task_params["output_path"] = str(OUTPUTS_DIR / f"{request.task_type}_{ts}.shp")

        result = await _execute_qgis(task_params)

        if result.get("success"):
            output_path = task_params.get("output_path", "")
            output_filename = Path(output_path).name if output_path else ""
            return {
                "success": True,
                "result": result.get("result"),
                "output_path": output_path,
                "output_filename": output_filename,
                "message": "空间分析完成"
            }
        else:
            raise HTTPException(
                status_code=500,
                detail=result.get("message", "处理失败")
            )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"QGIS 同步任务执行失败: {str(e)}")
        raise HTTPException(status_code=500, detail=f"任务执行异常: {str(e)}")


# ============================================================================
# 空间分析结果文件管理
# ============================================================================

class AnalysisResult(BaseModel):
    filename: str
    size: int
    modified_time: str
    layer_type: str = "analysis_result"

class AnalysisBatchGroup(BaseModel):
    batch_id: str
    run_type: str
    label: str
    timestamp: str
    files: list[AnalysisResult]

# 配置结果保留策略
MAX_RESULTS = 20  # 最多保留 20 个结果
MAX_AGE_DAYS = 7  # 超过 7 天的结果将被删除


def _write_batch_meta(batch_id: str, run_type: str, filenames: list[str]):
    from datetime import datetime
    meta_path = OUTPUTS_DIR / f"{batch_id}.batch.json"
    meta = {
        "batch_id": batch_id,
        "run_type": run_type,
        "timestamp": datetime.now().isoformat(),
        "filenames": [f for f in filenames if f],
    }
    with open(meta_path, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=2)
    logger.info(f"[batch] 写入批次元数据: {batch_id} ({len(meta['filenames'])} 文件)")


@router.get("/results")
async def list_analysis_results():
    """获取空间分析结果文件列表，并自动清理过期文件"""
    try:
        await cleanup_old_results()

        existing_files: dict[str, tuple[int, str]] = {}
        if OUTPUTS_DIR.exists():
            for file_path in OUTPUTS_DIR.iterdir():
                if file_path.is_file() and file_path.suffix.lower() in ['.shp', '.geojson', '.json'] and not file_path.name.endswith('.batch.json'):
                    stat = file_path.stat()
                    existing_files[file_path.name] = (stat.st_size, str(stat.st_mtime))

        groups: list[dict] = []
        grouped_filenames: set[str] = set()
        from datetime import datetime as dt_module

        if OUTPUTS_DIR.exists():
            batch_files = sorted(OUTPUTS_DIR.glob("*.batch.json"), key=lambda p: p.stat().st_mtime, reverse=True)
            for meta_path in batch_files:
                try:
                    with open(meta_path, "r", encoding="utf-8") as fh:
                        meta = json.load(fh)
                except Exception:
                    continue

                batch_files_list: list[dict] = []
                for fn in meta.get("filenames", []):
                    if fn in existing_files:
                        size, mtime = existing_files[fn]
                        batch_files_list.append({
                            "filename": fn,
                            "size": size,
                            "modified_time": mtime,
                            "layer_type": "analysis_result"
                        })
                        grouped_filenames.add(fn)

                if batch_files_list:
                    batch_id = meta.get("batch_id", meta_path.stem)
                    run_type = meta.get("run_type", "分析")
                    ts_raw = meta.get("timestamp", "")
                    try:
                        ts = dt_module.fromisoformat(ts_raw)
                        label = f"{ts.strftime('%Y-%m-%d %H:%M')} {run_type}"
                    except Exception:
                        label = f"{batch_id} {run_type}"
                    groups.append({
                        "batch_id": batch_id,
                        "run_type": run_type,
                        "label": label,
                        "timestamp": ts_raw,
                        "files": batch_files_list,
                    })
                else:
                    try:
                        meta_path.unlink()
                    except Exception:
                        pass

        orphan_files: list[dict] = []
        for fn in existing_files:
            if fn not in grouped_filenames:
                size, mtime = existing_files[fn]
                orphan_files.append({
                    "filename": fn,
                    "size": size,
                    "modified_time": mtime,
                    "layer_type": "analysis_result"
                })

        if orphan_files:
            orphan_files.sort(key=lambda x: x["modified_time"], reverse=True)
            groups.append({
                "batch_id": "orphan",
                "run_type": "未分组",
                "label": "未分组结果",
                "timestamp": "",
                "files": orphan_files,
            })

        return groups
    except Exception as e:
        import traceback
        logger.error(f"获取分析结果列表失败: {str(e)}")
        logger.error(f"详细错误: {traceback.format_exc()}")
        raise HTTPException(status_code=500, detail=f"获取结果列表失败: {str(e)}")


async def cleanup_old_results():
    """清理过期的分析结果文件"""
    import time
    if not OUTPUTS_DIR.exists():
        return

    # 获取所有结果文件
    files = []
    for f in OUTPUTS_DIR.iterdir():
        if f.is_file() and f.suffix.lower() in ['.shp', '.geojson', '.json']:
            stat = f.stat()
            files.append((f, stat.st_mtime))

    # 按修改时间倒序排序
    files.sort(key=lambda x: x[1], reverse=True)

    # 超过最大数量限制的旧文件（只保留 Path 对象）
    files_to_delete = [f for f, mtime in files[MAX_RESULTS:]]

    # 超过 7 天的文件（只保留 Path 对象）
    current_time = time.time()
    max_age_seconds = MAX_AGE_DAYS * 24 * 60 * 60
    old_files = [f for f, mtime in files if current_time - mtime > max_age_seconds]
    files_to_delete.extend(old_files)

    # 去重
    files_to_delete = list(set(files_to_delete))

    # 删除文件
    for f in files_to_delete:
        try:
            f.unlink()
            logger.info(f"已清理过期结果文件: {f.name}")
        except Exception as e:
            logger.warning(f"清理文件失败 {f.name}: {e}")

@router.get("/results/{filename}")
async def get_analysis_result_geojson(filename: str):
    """获取空间分析结果文件的GeoJSON数据"""
    try:
        if not filename.endswith(('.shp', '.geojson', '.json')):
            raise HTTPException(status_code=400, detail="不支持的文件类型")

        file_path = OUTPUTS_DIR / filename

        if not file_path.exists():
            raise HTTPException(status_code=404, detail="结果文件不存在")

        # 如果是GeoJSON或JSON文件，直接返回
        if filename.endswith(('.geojson', '.json')):
            import aiofiles
            async with aiofiles.open(file_path, 'r', encoding='utf-8') as f:
                content = await f.read()
                return json.loads(content)

        # 如果是SHP文件，转换为GeoJSON
        elif filename.endswith('.shp'):
            try:
                import geopandas as gpd
                gdf = gpd.read_file(file_path)

                # 如果坐标系不是WGS84，尝试转换
                if gdf.crs and gdf.crs != 'EPSG:4326':
                    try:
                        gdf = gdf.to_crs('EPSG:4326')
                    except Exception as crs_error:
                        logger.warning(f"坐标系转换失败: {crs_error}")

                geojson = gdf.__geo_interface__
                return geojson

            except Exception as shp_error:
                logger.error(f"SHP文件读取失败: {shp_error}")
                raise HTTPException(status_code=500, detail=f"无法读取SHP文件: {str(shp_error)}")

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"获取分析结果失败: {str(e)}")
        raise HTTPException(status_code=500, detail=f"获取结果失败: {str(e)}")

@router.delete("/results")
async def clear_analysis_results():
    """清理所有空间分析结果文件"""
    try:
        deleted_files = []
        if OUTPUTS_DIR.exists():
            for file_path in OUTPUTS_DIR.iterdir():
                if file_path.is_file():
                    file_path.unlink()
                    deleted_files.append(file_path.name)

        logger.info(f"清理了 {len(deleted_files)} 个分析结果文件")
        return {
            "success": True,
            "message": f"成功清理 {len(deleted_files)} 个结果文件",
            "deleted_files": deleted_files
        }
    except Exception as e:
        logger.error(f"清理分析结果失败: {str(e)}")
        raise HTTPException(status_code=500, detail=f"清理失败: {str(e)}")


# ============================================================================
# 面积统计
# ============================================================================

from pyproj import Geod

GEOD_WGS84 = Geod(ellps="WGS84")

def calculate_geodesic_area_sqkm(geojson: dict) -> dict:
    features = geojson.get("features", [])
    if not features:
        return {"total_area_sqkm": 0, "total_area_hectare": 0, "total_area_mu": 0, "polygon_count": 0, "feature_count": 0, "per_feature": []}

    per_feature = []
    total_area = 0.0
    polygon_count = 0

    for i, feature in enumerate(features):
        geom = feature.get("geometry")
        if not geom:
            continue
        geom_type = geom.get("type", "")
        coords = geom.get("coordinates")

        if geom_type == "Polygon":
            area_m2 = _polygon_area(coords)
            total_area += area_m2
            polygon_count += 1
            per_feature.append({
                "index": i,
                "area_sqkm": round(area_m2 / 1e6, 6),
                "area_hectare": round(area_m2 / 1e4, 4),
                "area_mu": round(area_m2 * 0.0015, 2),
            })
        elif geom_type == "MultiPolygon":
            poly_areas = []
            for poly_coords in coords:
                area_m2 = _polygon_area(poly_coords)
                total_area += area_m2
                poly_areas.append(area_m2)
                polygon_count += 1
            feature_area = sum(poly_areas)
            per_feature.append({
                "index": i,
                "area_sqkm": round(feature_area / 1e6, 6),
                "area_hectare": round(feature_area / 1e4, 4),
                "area_mu": round(feature_area * 0.0015, 2),
            })

    return {
        "total_area_sqkm": round(total_area / 1e6, 6),
        "total_area_hectare": round(total_area / 1e4, 4),
        "total_area_mu": round(total_area * 0.0015, 2),
        "feature_count": len(features),
        "polygon_count": polygon_count,
        "per_feature": per_feature,
    }


def _polygon_area(coords: list) -> float:
    if not coords or not coords[0]:
        return 0.0
    ring = coords[0]
    if len(ring) < 3:
        return 0.0
    lons = [p[0] for p in ring]
    lats = [p[1] for p in ring]
    try:
        area, _ = GEOD_WGS84.polygon_area_perimeter(lons, lats)
        return abs(area)
    except Exception:
        return 0.0


class AreaStatsRequest(BaseModel):
    filename: str


@router.get("/results/{filename}/area-stats")
async def get_area_statistics(filename: str):
    """获取分析结果的面积统计信息"""
    import geopandas as gpd

    try:
        file_path = OUTPUTS_DIR / filename
        if not file_path.exists():
            raise HTTPException(status_code=404, detail="结果文件不存在")

        if filename.endswith('.geojson') or filename.endswith('.json'):
            import json
            with open(file_path, 'r', encoding='utf-8') as f:
                geojson = json.load(f)
        elif filename.endswith('.shp'):
            gdf = gpd.read_file(file_path)
            if gdf.crs and gdf.crs != 'EPSG:4326':
                gdf = gdf.to_crs('EPSG:4326')
            geojson = gdf.__geo_interface__
        else:
            raise HTTPException(status_code=400, detail="不支持的文件格式")

        stats = calculate_geodesic_area_sqkm(geojson)

        return {
            "success": True,
            "filename": filename,
            "statistics": stats,
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"面积统计失败: {str(e)}")
        raise HTTPException(status_code=500, detail=f"面积统计失败: {str(e)}")


# ============================================================================
# 全交叉冲突检测
# ============================================================================

CATEGORY_LABELS: dict[str, str] = {
    "urban_space": "城镇空间",
    "agricultural_space": "农业空间",
    "ecological_space": "生态空间",
    "urban_boundary": "城镇开发边界",
    "farmland_redline": "永久基本农田保护红线",
    "ecological_redline": "生态保护红线",
}


@router.post("/full-cross-detect")
async def run_full_cross_detect():
    """对已上传的所有分类做 C(n,2) 两两相交分析，输出冲突检测结果"""
    from .shp import SPACE_MAPPING
    import geopandas as gpd

    try:
        available: dict[str, str] = {}
        for key, dir_path in SPACE_MAPPING.items():
            if dir_path.exists():
                shp_files = list(dir_path.glob("*.shp"))
                if shp_files:
                    available[key] = str(shp_files[0].resolve())

        cat_keys = sorted(available.keys())
        if len(cat_keys) < 2:
            raise HTTPException(status_code=400, detail=f"至少需要 2 类数据才能执行全交叉检测，当前仅 {len(cat_keys)} 类：{', '.join(CATEGORY_LABELS.get(k, k) for k in cat_keys)}")

        from datetime import datetime
        import uuid

        batch_id = f"cross_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        results: list[dict] = []
        pairs_executed = 0
        conflicts_found = 0

        for i in range(len(cat_keys)):
            for j in range(i + 1, len(cat_keys)):
                source = cat_keys[i]
                target = cat_keys[j]
                source_label = CATEGORY_LABELS.get(source, source)
                target_label = CATEGORY_LABELS.get(target, target)
                pair_name = f"{source_label} × {target_label}"

                try:
                    path_a = available[source]
                    path_b = available[target]
                    
                    logger.info(f"[full-cross-detect] 正在分析: {pair_name}")
                    logger.info(f"[full-cross-detect]   图层A: {path_a}")
                    logger.info(f"[full-cross-detect]   图层B: {path_b}")
                    
                    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                    output_filename = f"cross_{source}_{target}_{ts}.shp"
                    output_path = str(OUTPUTS_DIR / output_filename)

                    # 使用 QGIS 执行相交分析
                    qgis_task_params = {
                        "task_type": "intersection",
                        "input_layer": path_a,
                        "overlay_layer": path_b,
                        "output_path": output_path,
                    }
                    qgis_result = await _execute_qgis(qgis_task_params)
                    pairs_executed += 1
                    
                    logger.info(f"[full-cross-detect] 相交分析结果: success={qgis_result.get('success')}, feature_count={qgis_result.get('feature_count', 'N/A')}")

                    conflict_count = 0
                    conflict_area_sqkm = 0.0
                    conflict_area_hectare = 0.0
                    conflict_area_mu = 0.0
                    status = "error"
                    reason = qgis_result.get("error", "处理失败")

                    if qgis_result.get("success"):
                        output_path_shp = Path(output_path)
                        if not output_path_shp.exists():
                            reason = "输出文件未生成"
                        else:
                            # 优先使用 _execute_qgis 返回的 feature_count
                            conflict_count = qgis_result.get("feature_count", 0)
                            if conflict_count > 0:
                                gdf = gpd.read_file(output_path_shp)
                                if gdf.crs and gdf.crs != 'EPSG:4326':
                                    gdf = gdf.to_crs('EPSG:4326')
                                geojson = gdf.__geo_interface__
                                stats = calculate_geodesic_area_sqkm(geojson)
                                conflict_area_sqkm = stats["total_area_sqkm"]
                                conflict_area_hectare = stats["total_area_hectare"]
                                conflict_area_mu = stats["total_area_mu"]
                                conflicts_found += 1
                                status = "conflict"
                                logger.info(f"[full-cross-detect] 发现 {conflict_count} 个冲突要素，面积: {conflict_area_hectare} ha")
                            else:
                                status = "ok"
                                logger.info(f"[full-cross-detect] 无冲突要素")

                except Exception as pair_err:
                    logger.warning(f"全交叉检测配对失败 {pair_name}: {pair_err}")
                    output_filename = ""
                    pairs_executed += 1
                    status = "error"
                    reason = f"配对处理异常: {str(pair_err)}"
                    conflict_count = 0
                    conflict_area_sqkm = 0.0
                    conflict_area_hectare = 0.0
                    conflict_area_mu = 0.0

                results.append({
                    "source": source,
                    "target": target,
                    "source_label": source_label,
                    "target_label": target_label,
                    "pair_name": pair_name,
                    "output_filename": output_filename,
                    "status": status,
                    "conflict_count": conflict_count,
                    "conflict_area_sqkm": round(conflict_area_sqkm, 6),
                    "conflict_area_hectare": round(conflict_area_hectare, 4),
                    "conflict_area_mu": round(conflict_area_mu, 2),
                    "reason": reason if status == "error" else "",
                })

        output_filenames = [r["output_filename"] for r in results if r.get("output_filename")]
        if output_filenames:
            _write_batch_meta(batch_id, "全交叉检测", output_filenames)

        total_area_ha = sum(r.get("conflict_area_hectare", 0) for r in results)
        total_area_mu = sum(r.get("conflict_area_mu", 0) for r in results)
        data_fns = [f.name for d in SPACE_MAPPING.values() if d.exists() for f in d.glob("*.shp")]
        try:
            run_id = insert_analysis_run(batch_id, "全交叉检测",
                [CATEGORY_LABELS.get(k, k) for k in cat_keys], data_fns,
                len(results), conflicts_found, total_area_ha, total_area_mu)
            for r in results:
                if r.get("status") not in ("conflict", "ok"):
                    continue
                insert_pair_result(run_id, r.get("source", ""), r.get("target", ""),
                    r.get("output_filename", ""),
                    r.get("conflict_count", 0),
                    r.get("conflict_area_hectare", 0),
                    r.get("conflict_area_mu", 0),
                    0, 0, r.get("conflict_count", 0),
                    0, 0, "{}",
                    r.get("status", "ok"))
        except Exception as db_err:
            logger.warning(f"[db] 保存分析记录失败: {db_err}")

        return {
            "success": True,
            "batch_id": batch_id,
            "total_categories": len(cat_keys),
            "total_pairs": len(results),
            "pairs_executed": pairs_executed,
            "conflicts_found": conflicts_found,
            "results": results,
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"全交叉检测失败: {str(e)}")
        raise HTTPException(status_code=500, detail=f"全交叉检测失败: {str(e)}")


# ============================================================================
# 结果导出
# ============================================================================

@router.get("/results/{filename}/download")
async def download_result_file(filename: str):
    """下载分析结果文件（SHP/GeoJSON）"""
    file_path = OUTPUTS_DIR / filename
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="结果文件不存在")

    try:
        if filename.endswith('.geojson') or filename.endswith('.json'):
            media_type = 'application/geo+json'
        else:
            media_type = 'application/octet-stream'

        return FileResponse(
            path=str(file_path),
            filename=filename,
            media_type=media_type,
        )
    except Exception as e:
        logger.error(f"下载结果文件失败: {str(e)}")
        raise HTTPException(status_code=500, detail=f"下载失败: {str(e)}")


@router.get("/results/{filename}/export-geojson")
async def export_result_as_geojson(filename: str):
    """将分析结果导出为 GeoJSON 格式下载"""
    try:
        file_path = OUTPUTS_DIR / filename
        if not file_path.exists():
            raise HTTPException(status_code=404, detail="结果文件不存在")

        if filename.endswith('.geojson') or filename.endswith('.json'):
            import json
            with open(file_path, 'r', encoding='utf-8') as f:
                content = f.read()
            geojson_name = filename
        elif filename.endswith('.shp'):
            import geopandas as gpd
            gdf = gpd.read_file(file_path)
            if gdf.crs and gdf.crs != 'EPSG:4326':
                gdf = gdf.to_crs('EPSG:4326')
            import json
            content = json.dumps(gdf.__geo_interface__, ensure_ascii=False, default=str)
            geojson_name = filename.replace('.shp', '.geojson')
        else:
            raise HTTPException(status_code=400, detail="不支持的文件格式")

        return Response(
            content=content,
            media_type='application/geo+json',
            headers={"Content-Disposition": f'attachment; filename="{geojson_name}"'},
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"导出GeoJSON失败: {str(e)}")
        raise HTTPException(status_code=500, detail=f"导出失败: {str(e)}")


class AnalysisReportRequest(BaseModel):
    result_files: list[str]
    source_categories: Optional[list[str]] = None
    target_categories: Optional[list[str]] = None
    data_filenames: Optional[list[str]] = None
    analysis_type: str = "conflict_detect"


class ExportReportRequest(BaseModel):
    report_name: str
    result_files: list[str]
    report_json: dict


@router.post("/analysis-report")
async def generate_analysis_report(request: AnalysisReportRequest):
    """生成结构化分析报告 JSON（6章模板），用于 LLM 填充自然语言"""
    report = {
        "report_title": "三区三线冲突检测分析报告",
        "generated_at": str(Path(".").stat().st_mtime),
        "analysis_type": request.analysis_type,
        "chapter_1_project_overview": {
            "analysis_date": __import__("datetime").datetime.now().isoformat(),
            "data_sources": request.source_categories or [],
            "data_filenames": request.data_filenames or [],
            "target_layers": request.target_categories or [],
            "detection_purpose": "冲突检测" if request.analysis_type == "conflict_detect" else "面积统计",
            "coordinate_system": "EPSG:4326 (CGCS2000)",
        },
        "chapter_2_methods": {
            "technical_route": "数据预处理 → 空间叠加相交分析(Intersection) → 冲突图斑生成 → 面积计算 → 合规判定",
            "algorithms_used": ["intersection"],
            "software": "QGIS Python API",
            "area_calculation": "pyproj 测地面积计算",
        },
        "chapter_3_conflict_results": {
            "summary_table": [],
            "details": [],
        },
        "chapter_4_conflict_classification": {
            "management_boundary_conflicts": [],
            "total_classified": 0,
        },
        "chapter_5_compliance_conclusion": {
            "overall_result": "pending",
            "conclusions": [],
        },
        "chapter_6_recommendations": [],
    }

    import geopandas as gpd

    for filename in request.result_files:
        file_path = OUTPUTS_DIR / filename
        if not file_path.exists():
            report["chapter_3_conflict_results"]["details"].append({
                "filename": filename,
                "status": "not_found",
                "error": "文件不存在",
            })
            continue

        try:
            if filename.endswith('.geojson') or filename.endswith('.json'):
                with open(file_path, 'r', encoding='utf-8') as f:
                    geojson = json.load(f)
                stats = calculate_geodesic_area_sqkm(geojson)
            elif filename.endswith('.shp'):
                gdf = gpd.read_file(file_path)
                if gdf.crs and gdf.crs != 'EPSG:4326':
                    gdf = gdf.to_crs('EPSG:4326')
                geojson = gdf.__geo_interface__
                stats = calculate_geodesic_area_sqkm(geojson)
            else:
                continue

            feature_count = stats["feature_count"]
            total_area = stats["total_area_sqkm"]

            detail = {
                "filename": filename,
                "feature_count": feature_count,
                "polygon_count": stats["polygon_count"],
                "total_area_sqkm": total_area,
                "total_area_hectare": stats["total_area_hectare"],
                "total_area_mu": stats["total_area_mu"],
                "status": "conflict" if (feature_count > 0 and total_area > 0) else "ok",
                "largest_feature_sqkm": 0.0,
                "smallest_feature_sqkm": 0.0,
            }

            if stats.get("per_feature"):
                areas = [f["area_sqkm"] for f in stats["per_feature"] if f["area_sqkm"] > 0]
                if areas:
                    detail["largest_feature_sqkm"] = round(max(areas), 6)
                    detail["smallest_feature_sqkm"] = round(min(areas), 6)

            report["chapter_3_conflict_results"]["details"].append(detail)

            report["chapter_3_conflict_results"]["summary_table"].append({
                "filename": filename,
                "conflict_count": feature_count,
                "total_area_sqkm": total_area,
                "total_area_hectare": stats["total_area_hectare"],
                "total_area_mu": stats["total_area_mu"],
            })

            if detail["status"] == "conflict":
                report["chapter_4_conflict_classification"]["management_boundary_conflicts"].append({
                    "filename": filename,
                    "conflict_type": "管理边界冲突（空间重叠）",
                    "coordinated_possible": total_area < 1.0,
                })
                report["chapter_4_conflict_classification"]["total_classified"] += 1

        except Exception as e:
            logger.error(f"处理结果文件 {filename} 失败: {e}")
            report["chapter_3_conflict_results"]["details"].append({
                "filename": filename,
                "status": "error",
                "error": str(e),
            })

    total_conflicts = sum(
        1 for d in report["chapter_3_conflict_results"]["details"] if d.get("status") == "conflict"
    )
    total_conflict_area = sum(
        d.get("total_area_sqkm", 0) for d in report["chapter_3_conflict_results"]["details"] if d.get("status") == "conflict"
    )

    if total_conflicts == 0 and len(report["chapter_3_conflict_results"]["details"]) > 0:
        report["chapter_5_compliance_conclusion"]["overall_result"] = "通过"
        report["chapter_5_compliance_conclusion"]["conclusions"].append({
            "item": "三区三线管控",
            "result": "符合",
            "detail": "项目用地与三区三线管控要求不冲突",
        })
    elif total_conflicts > 0:
        report["chapter_5_compliance_conclusion"]["overall_result"] = "有条件通过" if total_conflict_area < 1.0 else "不通过"
        report["chapter_5_compliance_conclusion"]["conclusions"].append({
            "item": "三区三线管控",
            "result": report["chapter_5_compliance_conclusion"]["overall_result"],
            "detail": f"存在 {total_conflicts} 处可协调冲突" if total_conflict_area < 1.0 else f"存在 {total_conflicts} 处冲突，总面积 {round(total_conflict_area, 4)} km²",
        })

    report["chapter_6_recommendations"] = [
        "建议对冲突斑块进行现场核实",
        "零星破碎斑块可通过微调优化减少冲突",
        "刚性冲突区域建议调整项目选址方案",
    ]

    return {"success": True, "report": report}


@router.post("/export-report")
async def export_report(request: ExportReportRequest):
    """将分析报告保存到 exports 目录，每次导出创建新文件夹（带时间戳避免覆盖）"""
    from datetime import date, datetime

    today = date.today().isoformat()
    ts = datetime.now().strftime("%H%M%S")
    export_dir = EXPORTS_DIR / today / f"{request.report_name}_{ts}"
    export_dir.mkdir(parents=True, exist_ok=True)

    json_path = export_dir / "冲突报告.json"
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(request.report_json, f, ensure_ascii=False, indent=2)

    md_path = export_dir / "冲突报告.md"
    md_content = _build_markdown_report(request.report_json)
    with open(md_path, "w", encoding="utf-8") as f:
        f.write(md_content)

    for filename in request.result_files:
        src = OUTPUTS_DIR / filename
        if src.exists():
            import shutil
            shutil.copy2(src, export_dir / filename)

    return {
        "success": True,
        "export_path": str(export_dir),
        "files": [p.name for p in sorted(export_dir.iterdir()) if p.is_file()],
    }


def _parse_result_filename(filename: str) -> dict:
    name = filename.rsplit(".", 1)[0]
    parts = name.split("_")
    source = ""
    target = ""
    for i, p in enumerate(parts):
        if p in ("cross", "pair"):
            if i + 1 < len(parts):
                source = parts[i + 1]
            if i + 2 < len(parts):
                target = parts[i + 2]
            break
    if not source:
        date_idx = len(parts) - 2
        if date_idx > 0 and len(parts[date_idx]) == 8 and parts[date_idx].isdigit():
            source_candidates = parts[1:date_idx]
            if len(source_candidates) >= 2:
                source = source_candidates[0]
                target = source_candidates[1]
    source_label = CATEGORY_LABELS.get(source, source) if source else "未知"
    target_label = CATEGORY_LABELS.get(target, target) if target else "未知"
    return {"source": source, "target": target, "source_label": source_label, "target_label": target_label}


def _build_markdown_report(report: dict) -> str:
    """将报告 JSON 转换为 Markdown 文本"""
    lines = []
    lines.append(f"# {report.get('report_title', '三区三线冲突检测分析报告')}")
    lines.append("")
    lines.append(f"> 生成时间：{report.get('generated_at', '')}")
    lines.append("")
    lines.append("---")
    lines.append("")
    lines.append("## 一、项目概况")
    overview = report.get("chapter_1_project_overview", {})
    lines.append(f"- 检测日期：{overview.get('analysis_date', '')}")
    lines.append(f"- 数据来源：{', '.join(overview.get('data_sources', [])) or '未指定'}")
    filenames = overview.get('data_filenames', [])
    if filenames:
        lines.append(f"- 数据文件：{', '.join(filenames)}")
    lines.append(f"- 检测目的：{overview.get('detection_purpose', '冲突检测')}")
    lines.append(f"- 坐标系统：{overview.get('coordinate_system', 'EPSG:4326')}")
    lines.append("")
    lines.append("## 二、检测方法")
    methods = report.get("chapter_2_methods", {})
    lines.append(f"- 技术路线：{methods.get('technical_route', '')}")
    lines.append(f"- 分析算法：{', '.join(methods.get('algorithms_used', ['intersection']))}")
    lines.append(f"- 分析工具：{methods.get('software', 'QGIS')}")
    lines.append(f"- 面积计算：{methods.get('area_calculation', 'pyproj 测地面积计算')}")
    lines.append("")
    lines.append("## 三、冲突检测结果")
    ch3 = report.get("chapter_3_conflict_results", {})
    overall = ch3.get("overall", {})
    lines.append(f"**总计：{overall.get('conflict_count', 0)} 个冲突斑块，{overall.get('area_ha', 0)} ha / {overall.get('area_mu', 0)} 亩**")
    lines.append("")
    lines.append("### 3.1 按数据对分组")
    lines.append("")
    lines.append("| 数据对 | 冲突数 | 面积(ha) | 面积(亩) | 最大(ha) | 最小(ha) | 重度 | 中度 | 轻度 |")
    lines.append("|--------|--------|----------|----------|----------|----------|------|------|------|")
    for bp in ch3.get("by_category_pair", []):
        sev = bp.get("severity_distribution", {})
        lines.append(
            f"| {bp.get('pair_label', '')} | {bp.get('conflict_count', 0)} "
            f"| {bp.get('area_ha', 0)} | {bp.get('area_mu', 0)} "
            f"| {bp.get('max_feature_area_ha', 0)} | {bp.get('min_feature_area_ha', 0)} "
            f"| {sev.get('重度', 0)} | {sev.get('中度', 0)} | {sev.get('轻度', 0)} |"
        )
    lines.append("")
    lines.append("### 3.2 严重程度汇总")
    lines.append("")
    sev_sum = ch3.get("severity_summary", {})
    lines.append("| 级别 | 阈值 | 数量 | 面积(ha) |")
    lines.append("|------|------|------|----------|")
    for sev_name, sev_data in sev_sum.items():
        lines.append(f"| {sev_name} | {sev_data.get('threshold', '')} | {sev_data.get('count', 0)} | {sev_data.get('area_ha', 0)} |")
    lines.append("")
    lines.append("### 3.3 明细")
    lines.append("")
    lines.append("| 文件名 | 冲突斑块 | 面积(ha) | 面积(亩) |")
    lines.append("|--------|---------|----------|----------|")
    for row in ch3.get("summary_table", []):
        lines.append(
            f"| {row.get('filename', '')} | {row.get('conflict_count', 0)} "
            f"| {row.get('total_area_hectare', 0)} "
            f"| {row.get('total_area_mu', 0)} |"
        )
    lines.append("")
    lines.append("## 四、冲突分类")
    ch4 = report.get("chapter_4_conflict_classification", {})
    lines.append("")
    lines.append("### 4.1 按空间管控类型")
    lines.append("")
    lines.append("| 冲突类型 | 数据对 | 可协调性 | 冲突数 | 面积(ha) |")
    lines.append("|----------|--------|----------|--------|----------|")
    for item in ch4.get("by_spatial_type", []):
        lines.append(f"| {item.get('type', '')} | {item.get('pair', '')} | {item.get('coordination', '')} | {item.get('count', 0)} | {item.get('area_ha', 0)} |")
    lines.append("")
    lines.append("### 4.2 按严重程度")
    lines.append("")
    lines.append("| 级别 | 阈值 | 数量 | 面积(ha) |")
    lines.append("|------|------|------|----------|")
    for item in ch4.get("by_severity", []):
        lines.append(f"| {item.get('level', '')} | {item.get('threshold', '')} | {item.get('count', 0)} | {item.get('area_ha', 0)} |")
    lines.append("")
    lines.append("## 五、合规性审查结论")
    conclusion = report.get("chapter_5_compliance_conclusion", {})
    lines.append(f"**综合结论：{conclusion.get('overall_result', 'pending')}**")
    lines.append("")
    for c in conclusion.get("conclusions", []):
        lines.append(f"- {c.get('item', '')}：{c.get('result', '')} — {c.get('detail', '')}")
    lines.append("")
    per_criteria = conclusion.get("per_criteria", [])
    if per_criteria:
        lines.append("### 5.1 逐项判定")
        lines.append("")
        lines.append("| 审查项目 | 判定依据 | 结论 | 说明 |")
        lines.append("|----------|----------|------|------|")
        for pc in per_criteria:
            lines.append(f"| {pc.get('criterion', '')} | {pc.get('basis', '')} | {pc.get('judgment', '')} | {pc.get('detail', '')} |")
    lines.append("")
    lines.append("## 六、建议与处置方案")
    lines.append("")
    recommendations = report.get("chapter_6_recommendations", [])
    for i, r in enumerate(recommendations):
        rec_text = r.get("recommendation", r) if isinstance(r, dict) else r
        action_text = r.get("suggested_action", "") if isinstance(r, dict) else ""
        lines.append(f"### {i + 1}. {rec_text}")
        if action_text:
            lines.append(f"**处置建议：** {action_text}")
        lines.append("")
    return "\n".join(lines)


@router.get("/export-history")
async def list_export_history():
    """列出所有导出记录，按日期分组"""
    history: list[dict] = []
    if not EXPORTS_DIR.exists():
        return {"success": True, "history": history}

    for date_dir in sorted(EXPORTS_DIR.iterdir(), reverse=True):
        if not date_dir.is_dir():
            continue
        for report_dir in sorted(date_dir.iterdir()):
            if not report_dir.is_dir():
                continue
            files = [{"name": f.name, "size": f.stat().st_size} for f in sorted(report_dir.iterdir()) if f.is_file()]
            history.append({
                "date": date_dir.name,
                "report_name": report_dir.name,
                "files": files,
                "file_count": len(files),
            })

    return {"success": True, "history": history}


def _resolve_export_dir(date: str, report_name: str) -> Path:
    """解析导出目录：先精确匹配，再模糊匹配（兼容带/不带时间戳的旧记录）"""
    date_dir = EXPORTS_DIR / date
    if not date_dir.exists():
        logger.warning(f"[export-download] 日期目录不存在: {date_dir}")
        return EXPORTS_DIR / date / report_name  # 返回预期路径，调用方会 404

    exact = date_dir / report_name
    if exact.exists() and exact.is_dir():
        logger.info(f"[export-download] 精确匹配成功: {exact}")
        return exact

    # 模糊匹配：report_name 可能缺少时间戳后缀，在当前日期下查找前缀匹配
    logger.info(f"[export-download] 精确匹配失败，尝试模糊匹配: date_dir={date_dir}, report_name={report_name}")
    for d in sorted(date_dir.iterdir(), reverse=True):
        if d.is_dir() and d.name.startswith(report_name):
            logger.info(f"[export-download] 模糊匹配成功: {d}")
            return d

    logger.warning(f"[export-download] 模糊匹配也失败，所有目录: {[d.name for d in sorted(date_dir.iterdir()) if d.is_dir()]}")
    return exact  # 找不到，返回预期路径让调用方报 404


def _safe_zip_name(name: str) -> str:
    """将文件名中的非ASCII字符映射为ASCII安全名称，确保zipfile兼容性"""
    KNOWN = {
        "冲突报告.json": "conflict_report.json",
        "冲突报告.md": "conflict_report.md",
    }
    if name in KNOWN:
        return KNOWN[name]
    import re
    safe = re.sub(r'[^\x00-\x7F]', '_', name)
    safe = re.sub(r'_{2,}', '_', safe)
    safe = safe.replace("×", "_x_").replace("·", "_")
    return safe


def _safe_filename(name: str) -> str:
    """生成安全的下载文件名（用于 Content-Disposition），只保留ASCII和部分安全字符"""
    import re
    safe = re.sub(r'[^\x00-\x7F]', '_', name)
    safe = safe.replace("×", "_x_").replace("·", "_")
    safe = re.sub(r'_{2,}', '_', safe)
    safe = re.sub(r'^_|_$', '', safe)
    return safe


@router.get("/export-download")
async def download_export_zip(date: str, report_name: str):
    """将指定导出文件夹打包为 ZIP 下载"""
    export_dir = _resolve_export_dir(date, report_name)
    if not export_dir.exists() or not export_dir.is_dir():
        available = []
        date_dir = EXPORTS_DIR / date
        if date_dir.exists():
            available = [d.name for d in sorted(date_dir.iterdir()) if d.is_dir()]
        raise HTTPException(
            status_code=404,
            detail=f"导出记录不存在: requested='{report_name}', available on {date}: {available}"
        )

    try:
        logger.info(f"[export-download] 开始打包ZIP: export_dir={export_dir}")
        files = list(export_dir.iterdir())
        logger.info(f"[export-download] 目录内文件: {[f.name for f in files]}")
        zip_buffer = BytesIO()
        with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
            for file_path in sorted(export_dir.iterdir()):
                if file_path.is_file():
                    safe_name = _safe_zip_name(file_path.name)
                    logger.info(f"[export-download] 添加文件到ZIP: {file_path.name} -> {safe_name}")
                    # 用 writestr 代替 write，避免文件系统路径编码问题
                    zf.writestr(safe_name, file_path.read_bytes())

        zip_buffer.seek(0)
        safe_name = _safe_filename(report_name)
        logger.info(f"[export-download] ZIP打包成功，大小={zip_buffer.getbuffer().nbytes} bytes")
        return StreamingResponse(
            zip_buffer,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}.zip"'},
        )
    except Exception as e:
        logger.error(f"ZIP 打包失败: export_dir={export_dir}, error={str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"ZIP打包失败: {str(e)}")


@router.get("/export-download-file")
async def download_export_single_file(date: str, report_name: str, filename: str):
    """下载导出文件夹中的单个文件"""
    export_dir = _resolve_export_dir(date, report_name)
    file_path = export_dir / filename
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")

    return FileResponse(
        path=str(file_path),
        filename=filename,
    )


# ============================================================================
# 路径和 QGIS 诊断接口
# ============================================================================

@router.get("/debug-paths")
async def debug_paths():
    """
    诊断路径配置和 QGIS 可用性，用于排查服务器部署问题
    """
    import os
    import sys
    import platform
    import asyncio
    import subprocess
    from pathlib import Path

    result = {
        "timestamp": __import__("datetime").datetime.now().isoformat(),
        "config": {},
        "qgis": {},
        "data_files": {},
        "summary": {}
    }

    # =========================================
    # 1. 路径配置诊断
    # =========================================
    shp_base_dir = Path(os.getenv("SHP_BASE_DIR", "uploads/sanqu"))
    outputs_dir = Path(os.getenv("OUTPUTS_DIR", "outputs"))
    qgis_install_path = os.getenv("QGIS_INSTALL_PATH", get_qgis_install_path())

    # 如果是相对路径，转换为绝对路径
    if not shp_base_dir.is_absolute():
        shp_base_dir = Path.cwd() / shp_base_dir
    if not outputs_dir.is_absolute():
        outputs_dir = Path.cwd() / outputs_dir
    if not Path(qgis_install_path).is_absolute():
        qgis_install_path = Path.cwd() / qgis_install_path

    result["config"] = {
        "SHP_BASE_DIR": str(shp_base_dir),
        "SHP_BASE_DIR_exists": shp_base_dir.exists(),
        "SHP_BASE_DIR_is_absolute": shp_base_dir.is_absolute(),
        "QGIS_INSTALL_PATH": qgis_install_path,
        "QGIS_INSTALL_PATH_exists": Path(qgis_install_path).exists(),
        "QGIS_INSTALL_PATH_is_absolute": Path(qgis_install_path).is_absolute(),
        "current_working_dir": str(Path.cwd()),
        "OUTPUTS_DIR": str(outputs_dir),
        "OUTPUTS_DIR_exists": outputs_dir.exists(),
        "platform": platform.system(),
        "python_executable": sys.executable,
    }

    # =========================================
    # 2. QGIS 可用性诊断（通过 subprocess，与实际分析保持一致）
    # =========================================
    qgis_info = {
        "install_path": qgis_install_path,
        "install_path_exists": Path(qgis_install_path).exists(),
    }

    # 通过 subprocess 测试 QGIS（与 _execute_qgis 相同的调用方式）
    # 使用与 build_qgis_code() 和 get_qgis_env() 一致的路径配置
    qgis_test_script = """
import sys
import os

# 关键路径配置（与 qgisai.py 保持一致）
for p in ['/usr/share/qgis/python', '/usr/lib/python3/dist-packages']:
    if p not in sys.path:
        sys.path.insert(0, p)
for p in ['/usr/share/qgis/python/plugins', '/usr/lib/qgis/plugins', '/usr/lib/qgis']:
    if p not in sys.path:
        sys.path.insert(0, p)

os.environ['QT_QPA_PLATFORM'] = 'offscreen'
os.environ['GDAL_DATA'] = '/usr/share/gdal'
os.environ['PROJ_LIB'] = '/usr/share/proj'

# 自动检测 QGIS prefix path
qgis_base = '/usr'
for candidate in ['/usr', '/opt/qgis', '/usr/local/qgis']:
    lib_dir = os.path.join(candidate, 'lib')
    if os.path.isdir(lib_dir) and any(f.startswith('libqgis') for f in os.listdir(lib_dir) if os.path.isfile(os.path.join(lib_dir, f))):
        qgis_base = candidate
        break

print(f"QGIS_PREFIX_DETECTED:{qgis_base}")

# 检查关键路径
paths_to_check = [
    '/usr/share/qgis/python',
    '/usr/lib/python3/dist-packages',
    '/usr/share/qgis/python/plugins',
    '/usr/lib/qgis/plugins',
    '/usr/share/gdal',
    '/usr/share/proj',
]
for path in paths_to_check:
    exists = os.path.exists(path)
    print(f"PATH_{path}:{'EXISTS' if exists else 'MISSING'}")

# 使用与 build_qgis_code() 一致的初始化方式（类名是 Qgs* 不是 Qgis*）
from qgis.core import Qgis, QgsApplication
from processing.core.Processing import Processing
from qgis import processing

qgs = QgsApplication([], False)
qgs.setPrefixPath(qgis_base, True)
qgs.initQgis()
Processing.initialize()

print(f"QGIS_VERSION:{Qgis.QGIS_VERSION}")

key_algs = ['native:intersection', 'native:buffer', 'native:clip', 'native:reprojectlayer']
for alg in key_algs:
    try:
        processing.algorithmHelp(alg)
        print(f"ALG_{alg}:OK")
    except Exception:
        print(f"ALG_{alg}:MISSING")

# 检查 PyQt5/PyQt6 可用性
try:
    import PyQt5
    print("PYQT5:AVAILABLE")
except ImportError:
    print("PYQT5:MISSING")

try:
    import PyQt6
    print("PYQT6:AVAILABLE")
except ImportError:
    print("PYQT6:MISSING")
"""

    # 使用系统 Python 测试 QGIS（因为 QGIS 在系统级别）
    # 虚拟环境只有 PyQt5，QGIS 模块在系统 Python 中
    system_python = "/usr/bin/python3"

    try:
        proc = await asyncio.create_subprocess_exec(
            system_python, "-c", qgis_test_script,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env={
                **os.environ,
                "QT_QPA_PLATFORM": "offscreen",
                "GDAL_DATA": "/usr/share/gdal",
                "PROJ_LIB": "/usr/share/proj",
                "PYTHONPATH": "/usr/share/qgis/python:/usr/lib/python3/dist-packages",
                "QGIS_PLUGIN_PATH": "/usr/share/qgis/python/plugins:/usr/lib/qgis/plugins:/usr/lib/qgis"
            }
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=30.0)
        stdout_text = stdout.decode().strip()
        stderr_text = stderr.decode().strip()

        qgis_info["subprocess_exit_code"] = proc.returncode
        qgis_info["subprocess_stdout"] = stdout_text
        qgis_info["subprocess_stderr"] = stderr_text[:500] if stderr_text else ""

        if proc.returncode == 0:
            qgis_info["qgis_module_importable"] = True
            qgis_info["key_algorithms"] = {}
            qgis_info["path_status"] = {}
            qgis_info["pyqt_status"] = {}
            for line in stdout_text.splitlines():
                if line.startswith("QGIS_PREFIX_DETECTED:"):
                    qgis_info["detected_prefix"] = line.split(":", 1)[1]
                elif line.startswith("QGIS_VERSION:"):
                    qgis_info["qgis_version"] = line.split(":", 1)[1]
                elif line.startswith("ALGORITHM_COUNT:"):
                    qgis_info["algorithm_count"] = int(line.split(":", 1)[1])
                elif line.startswith("ALG_"):
                    # 格式: ALG_native:intersection:OK（算法名本身含冒号）
                    rest = line[4:]
                    if ":" in rest:
                        alg_name, alg_status = rest.rsplit(":", 1)
                        qgis_info["key_algorithms"][alg_name] = alg_status
                elif line.startswith("PATH_"):
                    # 解析路径状态: PATH_/usr/share/qgis/python:EXISTS
                    parts = line.split(":", 1)
                    if len(parts) == 2:
                        path_name = parts[0].replace("PATH_", "")
                        qgis_info["path_status"][path_name] = parts[1]
                elif line.startswith("PYQT"):
                    # 解析 PyQt 状态: PYQT5:AVAILABLE
                    parts = line.split(":", 1)
                    if len(parts) == 2:
                        qgis_info["pyqt_status"][parts[0]] = parts[1]
            qgis_info["processing_available"] = True
            qgis_info["test_result"] = {"success": True, "message": "QGIS subprocess 测试成功"}
        else:
            qgis_info["qgis_module_importable"] = False
            qgis_info["processing_available"] = False
            qgis_info["test_result"] = {"success": False, "message": f"subprocess 失败 (code {proc.returncode}): {stderr_text[:200]}"}
    except asyncio.TimeoutError:
        qgis_info["test_result"] = {"success": False, "message": "QGIS subprocess 超时（30秒）"}
    except Exception as e:
        qgis_info["test_result"] = {"success": False, "message": f"subprocess 异常: {str(e)[:200]}"}

    result["qgis"] = qgis_info

    # =========================================
    # 3. 数据文件诊断
    # =========================================
    from .shp import SPACE_MAPPING

    for key, dir_path in SPACE_MAPPING.items():
        # 尝试解析绝对路径
        resolved_dir = dir_path
        if not dir_path.is_absolute():
            resolved_dir = Path.cwd() / dir_path

        shp_files = []
        files_readable = False
        if resolved_dir.exists():
            shp_files = [f.name for f in resolved_dir.glob("*.shp")]
            # 测试文件是否可读
            try:
                if shp_files:
                    test_file = resolved_dir / shp_files[0]
                    with open(test_file, 'rb') as f:
                        f.read(4)
                    files_readable = True
            except Exception as e:
                files_readable = False
                qgis_info["file_read_error"] = str(e)

        result["data_files"][key] = {
            "category_label": CATEGORY_LABELS.get(key, key),
            "original_path": str(dir_path),
            "resolved_path": str(resolved_dir),
            "dir_exists": resolved_dir.exists(),
            "shp_files": shp_files,
            "files_readable": files_readable,
        }

    # =========================================
    # 4. 综合诊断结果
    # =========================================
    issues = []
    recommendations = []
    warnings = []

    # 检查配置问题
    if not shp_base_dir.exists():
        issues.append(f"SHP存储目录不存在: {shp_base_dir}")
        recommendations.append(f"请检查 SHP_BASE_DIR 环境变量配置")

    if not outputs_dir.exists():
        issues.append(f"输出目录不存在: {outputs_dir}")
        recommendations.append(f"请检查 OUTPUTS_DIR 环境变量配置")

    # 检查 QGIS 问题
    qgis_test = qgis_info.get("test_result", {})
    if not qgis_info.get("qgis_module_importable"):
        issues.append("QGIS 模块无法导入")
        recommendations.append("请确保 QGIS 已正确挂载，且路径配置正确")
        recommendations.append("提示：Docker中需确保QGIS路径 /usr/share/qgis/python 和 /usr/lib/python3/dist-packages 存在")
    elif not qgis_info.get("processing_available"):
        issues.append("QGIS Processing 模块不可用")
        recommendations.append("请检查 QGIS 安装是否完整，processing 插件可能未正确安装")
    elif not qgis_test.get("success"):
        issues.append(f"QGIS 测试失败: {qgis_test.get('message', '未知错误')}")
        recommendations.append("请检查 QGIS 路径配置和环境变量")

    # 检查关键路径状态
    path_status = qgis_info.get("path_status", {})
    critical_paths = {
        "/usr/share/qgis/python": "QGIS Python 模块",
        "/usr/share/qgis/python/plugins": "Processing 插件",
        "/usr/share/gdal": "GDAL 数据",
        "/usr/share/proj": "PROJ 数据",
    }
    missing_paths = []
    for path, desc in critical_paths.items():
        status = path_status.get(path, "UNKNOWN")
        if status != "EXISTS":
            missing_paths.append(f"{desc} ({path})")
    if missing_paths:
        issues.append(f"关键路径缺失: {', '.join(missing_paths)}")
        recommendations.append("请在 Dockerfile 中安装缺失的依赖包")

    # 检查 PyQt 依赖
    pyqt_status = qgis_info.get("pyqt_status", {})
    if not pyqt_status.get("PYQT5") == "AVAILABLE" and not pyqt_status.get("PYQT6") == "AVAILABLE":
        warnings.append("PyQt5/PyQt6 均未检测到，可能需要安装 python3-pyqt5")
        recommendations.append("Dockerfile 中添加: apt-get install -y python3-pyqt5 python3-sip")
    else:
        pyqt_version = "PyQt5" if pyqt_status.get("PYQT5") == "AVAILABLE" else "PyQt6"
        warnings.append(f"检测到 {pyqt_version}，QGIS GUI 依赖满足")

    # 检查 QGIS prefix 检测结果
    detected_prefix = qgis_info.get("detected_prefix")
    if detected_prefix:
        warnings.append(f"自动检测到 QGIS prefix: {detected_prefix}")
        # 如果检测到的 prefix 与配置不一致，给出警告
        if qgis_install_path and detected_prefix != qgis_install_path:
            warnings.append(f"注意：检测到的 prefix ({detected_prefix}) 与配置 ({qgis_install_path}) 不同")

    # 检查关键算法
    key_algs = qgis_info.get("key_algorithms", {})
    missing_algs = [alg for alg, status in key_algs.items() if status != "OK"]
    if missing_algs:
        issues.append(f"关键算法缺失: {', '.join(missing_algs)}")
        recommendations.append("请重新安装 QGIS 或检查 processing 插件是否启用")

    # 检查数据文件问题
    readable_data_count = sum(1 for v in result["data_files"].values() if v["files_readable"])
    if readable_data_count == 0:
        issues.append("所有数据文件均无法读取")
        recommendations.append("请检查文件权限或路径配置")

    result["summary"] = {
        "status": "error" if issues else "ok",
        "issues": issues,
        "warnings": warnings,
        "recommendations": recommendations,
        "readable_data_categories": readable_data_count,
    }

    return result


# ============================================================================
# AI Agent 对话（方案B：LLM驱动工具调用）
# ============================================================================

class AgentChatRequest(BaseModel):
    message: str
    history: list[dict] = []


class AgentChatResponse(BaseModel):
    reply: str
    function_calls: list[str] = []


MAX_AGENT_LOOP = 5
AGENT_TIMEOUT = 300.0

_FULL_CROSS_KEYWORDS = (
    "全交叉", "冲突检测", "检测冲突", "开始分析", "做分析", "交叉检测",
    "两两相交", "全面检测", "运行分析", "执行分析",
)


def _user_wants_full_cross_detect(message: str) -> bool:
    if not (message or "").strip():
        return False
    return any(kw in message for kw in _FULL_CROSS_KEYWORDS)


def _user_wants_export_report(message: str) -> bool:
    msg = (message or "").strip()
    return any(kw in msg for kw in ("导出报告", "导出结果", "生成报告", "保存报告"))


AGENT_SYSTEM_PROMPT = """你是一个国土空间规划智能分析助手，负责三区三线冲突检测分析。六类数据分类：urban_space(城镇空间)、agricultural_space(农业空间)、ecological_space(生态空间)、urban_boundary(城镇开发边界)、farmland_redline(永久基本农田保护红线)、ecological_redline(生态保护红线)。

你可以调用工具执行操作。调用方式是回复中包含 <function>工具名</function> 和可选的 <args>参数JSON</args>。

可用工具：
1. check_data_ready — 检查哪些分类已上传数据。无参数。
2. run_full_cross_detect — 对所有已上传分类执行两两相交全交叉冲突检测。无参数。
3. run_pair_analysis — 分析两个特定分类。参数: {"source": "分类key", "target": "分类key", "algorithm": "intersection"}
4. get_analysis_results — 获取当前分析结果文件列表。无参数。
5. export_report — 导出分析报告。无参数。
6. clear_uploaded_data — 清除所有已上传数据和分析结果。无参数。

核心原则（非常重要）：
- 准确判断用户意图：问操作指南 → 答操作步骤、问数据状态 → 查数据、要求分析 → 执行分析。不要把查数据当成万能回答。
- 用户问"如何操作""怎么用""流程是什么"时，直接讲清楚四步操作流程：
  1. 在左侧"数据上传"面板中，选择对应的分类上传SHP文件
  2. 在聊天栏告诉我你想做什么分析（如"做全交叉检测"）
  3. 我会自动执行分析，结果会显示在"分析结果"面板
  4. 分析完成后你可以说"导出报告"来保存结果
  讲完流程后可以追问是否需要检查当前数据状态。
- 问候/自我介绍（"你好""你是谁"）→ 直接简短回复，不调用工具。
- 用户说"开始分析""检测冲突""做全交叉" → 必须先 <function>check_data_ready</function>，收到结果后若 total_ready>=2 必须再调用 <function>run_full_cross_detect</function>，禁止只口头说"正在执行"而不调用工具。
- 用户说"导出报告""导出结果""生成报告""保存报告" → 直接调用 export_report 工具，不要口头说"正在导出"。
- 用户说"清除数据""清除分析""重新开始" → 直接调用 clear_uploaded_data 工具。
- 每次最多调用一个工具，等待结果后再继续。回复用中文，简洁直接。"""


async def _execute_agent_tool(tool_name: str, tool_args: dict) -> str:
    """执行 Agent 工具并返回 JSON 字符串结果"""
    from .shp import SPACE_MAPPING

    if tool_name == "check_data_ready":
        cats = {}
        for key, dir_path in SPACE_MAPPING.items():
            if dir_path.exists():
                shp_files = list(dir_path.glob("*.shp"))
                cats[key] = {
                    "ready": len(shp_files) > 0,
                    "label": CATEGORY_LABELS.get(key, key),
                    "file_count": len(shp_files),
                }
            else:
                cats[key] = {"ready": False, "label": CATEGORY_LABELS.get(key, key), "file_count": 0}
        ready_count = sum(1 for v in cats.values() if v["ready"])
        return json.dumps({"categories": cats, "total_ready": ready_count}, ensure_ascii=False)

    elif tool_name == "run_full_cross_detect":
        available: dict[str, str] = {}
        for key, dir_path in SPACE_MAPPING.items():
            if dir_path.exists():
                shp_files = list(dir_path.glob("*.shp"))
                if shp_files:
                    available[key] = str(shp_files[0].resolve())

        cat_keys = sorted(available.keys())
        if len(cat_keys) < 2:
            return json.dumps({"success": False, "error": f"至少需要2类数据，当前仅{len(cat_keys)}类"}, ensure_ascii=False)

        from datetime import datetime
        batch_id = f"cross_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
        results = []
        conflicts_found = 0

        for i in range(len(cat_keys)):
            for j in range(i + 1, len(cat_keys)):
                source = cat_keys[i]
                target = cat_keys[j]
                source_label = CATEGORY_LABELS.get(source, source)
                target_label = CATEGORY_LABELS.get(target, target)
                pair_name = f"{source_label} × {target_label}"

                try:
                    path_a = available[source]
                    path_b = available[target]
                    
                    logger.info(f"[agent-tool] 正在分析: {pair_name}")
                    logger.info(f"[agent-tool]   图层A: {path_a}")
                    logger.info(f"[agent-tool]   图层B: {path_b}")
                    
                    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                    output_filename = f"cross_{source}_{target}_{ts}.shp"
                    output_path = str(OUTPUTS_DIR / output_filename)
                    
                    # 使用 QGIS 执行相交分析
                    qgis_task_params = {
                        "task_type": "intersection",
                        "input_layer": path_a,
                        "overlay_layer": path_b,
                        "output_path": output_path,
                    }
                    qgis_result = await _execute_qgis(qgis_task_params)
                    
                    logger.info(f"[agent-tool] 相交分析结果: success={qgis_result.get('success')}, feature_count={qgis_result.get('feature_count', 'N/A')}")

                    conflict_count = 0
                    conflict_area_hectare = 0.0
                    conflict_area_mu = 0.0
                    status = "error"
                    reason = qgis_result.get("error", "处理失败")

                    if qgis_result.get("success"):
                        output_path_shp = Path(output_path)
                        if not output_path_shp.exists():
                            reason = "输出文件未生成"
                        else:
                            # 优先使用 _execute_qgis 返回的 feature_count
                            conflict_count = qgis_result.get("feature_count", 0)
                            if conflict_count > 0:
                                import geopandas as gpd
                                gdf = gpd.read_file(output_path_shp)
                                if gdf.crs and gdf.crs != 'EPSG:4326':
                                    gdf = gdf.to_crs('EPSG:4326')
                                geojson = gdf.__geo_interface__
                                stats = calculate_geodesic_area_sqkm(geojson)
                                conflict_area_hectare = stats["total_area_hectare"]
                                conflict_area_mu = stats["total_area_mu"]
                                conflicts_found += 1
                                status = "conflict"
                                logger.info(f"[agent-tool] 发现 {conflict_count} 个冲突要素，面积: {conflict_area_hectare} ha")
                            else:
                                status = "ok"
                                logger.info(f"[agent-tool] 无冲突要素")

                except Exception as pair_err:
                    logger.warning(f"全交叉检测配对失败 {pair_name}: {pair_err}")
                    output_filename = ""
                    status = "error"
                    reason = f"异常: {str(pair_err)[:200]}"
                    conflict_count = 0
                    conflict_area_hectare = 0.0
                    conflict_area_mu = 0.0

                results.append({
                    "pair_name": pair_name,
                    "output_filename": output_filename,
                    "status": status,
                    "conflict_count": conflict_count,
                    "conflict_area_hectare": round(conflict_area_hectare, 4),
                    "conflict_area_mu": round(conflict_area_mu, 2),
                    "reason": reason if status == "error" else "",
                })

        output_filenames = [r["output_filename"] for r in results if r.get("output_filename")]
        if output_filenames:
            _write_batch_meta(batch_id, "全交叉检测", output_filenames)

        total_area_ha = sum(r.get("conflict_area_hectare", 0) for r in results)
        total_area_mu = sum(r.get("conflict_area_mu", 0) for r in results)
        data_fns = [f.name for d in SPACE_MAPPING.values() if d.exists() for f in d.glob("*.shp")]
        try:
            run_id = insert_analysis_run(batch_id, "全交叉检测",
                [CATEGORY_LABELS.get(k, k) for k in cat_keys], data_fns,
                len(results), conflicts_found, total_area_ha, total_area_mu)
            for r in results:
                if r.get("status") not in ("conflict", "ok"):
                    continue
                src, tgt = r.get("pair_name", "×").split(" × ")
                src_key = next((k for k, v in CATEGORY_LABELS.items() if v == src), src)
                tgt_key = next((k for k, v in CATEGORY_LABELS.items() if v == tgt), tgt)
                insert_pair_result(run_id, src_key, tgt_key,
                    r.get("output_filename", ""),
                    r.get("conflict_count", 0),
                    r.get("conflict_area_hectare", 0),
                    r.get("conflict_area_mu", 0),
                    0, 0, r.get("conflict_count", 0),
                    0, 0, "{}",
                    r.get("status", "ok"))
        except Exception as db_err:
            logger.warning(f"[db] 保存分析记录失败: {db_err}")

        return json.dumps({
            "success": True,
            "batch_id": batch_id,
            "total_categories": len(cat_keys),
            "total_pairs": len(results),
            "conflicts_found": conflicts_found,
            "results": results,
        }, ensure_ascii=False)

    elif tool_name == "run_pair_analysis":
        source = tool_args.get("source", "")
        target = tool_args.get("target", "")
        algorithm = tool_args.get("algorithm", "intersection")

        if source not in SPACE_MAPPING or target not in SPACE_MAPPING:
            valid = list(SPACE_MAPPING.keys())
            return json.dumps({"success": False, "error": f"无效分类: {source}/{target}，可选: {valid}"}, ensure_ascii=False)

        src_dir = SPACE_MAPPING[source]
        tgt_dir = SPACE_MAPPING[target]
        src_files = list(src_dir.glob("*.shp")) if src_dir.exists() else []
        tgt_files = list(tgt_dir.glob("*.shp")) if tgt_dir.exists() else []
        if not src_files:
            return json.dumps({"success": False, "error": f"{CATEGORY_LABELS.get(source, source)}数据未上传"}, ensure_ascii=False)
        if not tgt_files:
            return json.dumps({"success": False, "error": f"{CATEGORY_LABELS.get(target, target)}数据未上传"}, ensure_ascii=False)

        path_a = str(src_files[0].resolve())
        path_b = str(tgt_files[0].resolve())
        
        logger.info(f"[agent-tool] 配对分析: {source} × {target}")
        logger.info(f"[agent-tool]   图层A: {path_a}")
        logger.info(f"[agent-tool]   图层B: {path_b}")

        from datetime import datetime
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        batch_id = f"pair_{ts}"
        output_filename = f"pair_{source}_{target}_{ts}.shp"
        output_path = str(OUTPUTS_DIR / output_filename)

        # 使用 QGIS 执行相交分析
        qgis_task_params = {
            "task_type": "intersection",
            "input_layer": path_a,
            "overlay_layer": path_b,
            "output_path": output_path,
        }
        qgis_result = await _execute_qgis(qgis_task_params)
        
        logger.info(f"[agent-tool] 配对分析结果: success={qgis_result.get('success')}")

        if not qgis_result.get("success"):
            return json.dumps({"success": False, "error": qgis_result.get("error", "分析失败")}, ensure_ascii=False)

        output_path_shp = Path(output_path)
        if not output_path_shp.exists():
            return json.dumps({"success": False, "error": "输出文件未生成"}, ensure_ascii=False)

        import geopandas as gpd
        gdf = gpd.read_file(output_path_shp)
        feature_count = qgis_result.get("feature_count", len(gdf))
        area_ha = 0.0
        area_mu = 0.0
        if feature_count > 0:
            try:
                if gdf.crs and gdf.crs != 'EPSG:4326':
                    gdf = gdf.to_crs('EPSG:4326')
                geojson = gdf.__geo_interface__
                stats = calculate_geodesic_area_sqkm(geojson)
                area_ha = stats["total_area_hectare"]
                area_mu = stats["total_area_mu"]
            except Exception as e:
                logger.warning(f"面积计算失败: {e}")

        source_label = CATEGORY_LABELS.get(source, source)
        target_label = CATEGORY_LABELS.get(target, target)
        _write_batch_meta(batch_id, "配对分析", [output_filename])

        data_fns = [f.name for d in SPACE_MAPPING.values() if d.exists() for f in d.glob("*.shp")]
        try:
            run_id = insert_analysis_run(batch_id, "配对分析",
                [source_label, target_label], data_fns,
                1, 1 if feature_count > 0 else 0, area_ha, area_mu)
            insert_pair_result(run_id, source, target,
                output_filename, feature_count, area_ha, area_mu,
                0, 0, feature_count,
                0, 0, "{}",
                "conflict" if feature_count > 0 else "ok")
        except Exception as db_err:
            logger.warning(f"[db] 保存分析记录失败: {db_err}")

        return json.dumps({
            "success": True,
            "pair": f"{source_label} × {target_label}",
            "algorithm": algorithm,
            "output_filename": output_filename,
            "feature_count": feature_count,
            "area_hectare": round(area_ha, 4),
            "area_mu": round(area_mu, 2),
        }, ensure_ascii=False)

    elif tool_name == "get_analysis_results":
        results = []
        if OUTPUTS_DIR.exists():
            for f in sorted(OUTPUTS_DIR.iterdir()):
                if f.is_file() and f.suffix.lower() in ['.shp', '.geojson', '.json']:
                    stat = f.stat()
                    size_kb = stat.st_size / 1024
                    results.append({
                        "filename": f.name,
                        "size_kb": round(size_kb, 1),
                    })
        return json.dumps({"success": True, "results": results, "total": len(results)}, ensure_ascii=False)

    elif tool_name == "export_report":
        import uuid
        import geopandas as gpd
        from datetime import date, datetime

        logger.info("[agent-tool] export_report 开始执行")

        filenames = []
        if OUTPUTS_DIR.exists():
            for f in sorted(OUTPUTS_DIR.iterdir()):
                if f.is_file() and f.suffix.lower() in ['.shp', '.geojson', '.json']:
                    filenames.append(f.name)
        if not filenames:
            logger.info("[agent-tool] export_report 无结果文件可导出")
            return json.dumps({"success": False, "error": "没有可导出的分析结果"}, ensure_ascii=False)

        available_cats = sorted(
            [CATEGORY_LABELS.get(k, k) for k in SPACE_MAPPING if SPACE_MAPPING[k].exists() and list(SPACE_MAPPING[k].glob("*.shp"))]
        )
        cat_part = "_".join(available_cats) if available_cats else "unknown"
        uid = uuid.uuid4().hex[:6]
        today = date.today().isoformat()
        report_name = f"{cat_part}_cross_{uid}"
        export_dir = EXPORTS_DIR / today / report_name
        export_dir.mkdir(parents=True, exist_ok=True)

        summary_table: list[dict] = []
        details: list[dict] = []
        overall_conflict_count = 0
        overall_area_ha = 0.0
        overall_area_mu = 0.0
        analysis_filenames = [f for f in filenames if f.lower().endswith('.shp')] if any(f.lower().endswith('.shp') for f in filenames) else filenames
        data_filenames = [f.name for d in SPACE_MAPPING.values() if d.exists() for f in d.glob("*.shp")]
        if not data_filenames:
            data_filenames = list(available_cats)

        for filename in filenames:
            file_path = OUTPUTS_DIR / filename
            if not file_path.exists():
                details.append({"filename": filename, "status": "not_found", "error": "文件不存在"})
                continue
            try:
                if filename.endswith('.geojson') or filename.endswith('.json'):
                    with open(file_path, 'r', encoding='utf-8') as f:
                        geojson = json.load(f)
                    stats = calculate_geodesic_area_sqkm(geojson)
                elif filename.endswith('.shp'):
                    gdf = gpd.read_file(file_path)
                    if gdf.crs and gdf.crs != 'EPSG:4326':
                        gdf = gdf.to_crs('EPSG:4326')
                    geojson = gdf.__geo_interface__
                    stats = calculate_geodesic_area_sqkm(geojson)
                else:
                    details.append({"filename": filename, "status": "skipped", "error": "不支持的文件格式"})
                    continue

                feature_count = stats.get("feature_count", 0)
                total_area_sqkm = stats.get("total_area_sqkm", 0)
                total_area_ha = stats.get("total_area_hectare", 0)
                total_area_mu = stats.get("total_area_mu", 0)
                overall_conflict_count += feature_count
                overall_area_ha += total_area_ha
                overall_area_mu += total_area_mu

                summary_table.append({
                    "filename": filename,
                    "conflict_count": feature_count,
                    "total_area_sqkm": total_area_sqkm,
                    "total_area_hectare": total_area_ha,
                    "total_area_mu": total_area_mu,
                })
                details.append({
                    "filename": filename,
                    "status": "ok",
                    "feature_count": feature_count,
                    "total_area_hectare": total_area_ha,
                    "total_area_mu": total_area_mu,
                })
            except Exception as e:
                details.append({"filename": filename, "status": "error", "error": str(e)})

        severity_order = [("重度", 10, "> 10 ha"), ("中度", 1, "1-10 ha"), ("轻度", 0, "< 1 ha")]
        severity_map: dict[str, dict] = {}
        by_pair: dict[str, dict] = {}
        for row in summary_table:
            fn = row["filename"]
            parts = _parse_result_filename(fn)
            pair_key = f"{parts['source_label']} × {parts['target_label']}"
            if pair_key not in by_pair:
                by_pair[pair_key] = {"source": parts["source"], "target": parts["target"],
                    "source_label": parts["source_label"], "target_label": parts["target_label"],
                    "conflict_count": 0, "area_ha": 0, "area_mu": 0, "max_ha": 0, "min_ha": float("inf"),
                    "files": [], "severity": {}}
            bp = by_pair[pair_key]
            bp["conflict_count"] += row["conflict_count"]
            bp["area_ha"] += row["total_area_hectare"]
            bp["area_mu"] += row["total_area_mu"]
            bp["files"].append(fn)
            for sev_name, sev_thresh, _ in severity_order:
                if row["total_area_hectare"] > sev_thresh:
                    bp["severity"][sev_name] = bp["severity"].get(sev_name, 0) + 1
                    break
            if row["total_area_hectare"] > bp["max_ha"] and row["conflict_count"] > 0:
                bp["max_ha"] = row["total_area_hectare"]
            if 0 < row["total_area_hectare"] < bp["min_ha"] and row["conflict_count"] > 0:
                bp["min_ha"] = row["total_area_hectare"]
        for bp in by_pair.values():
            if bp["min_ha"] == float("inf"):
                bp["min_ha"] = 0
            for _, area, _ in severity_order:
                sev_key = next((k for k, t, _ in severity_order if t == area), str(area))
                if sev_key not in bp["severity"]:
                    bp["severity"][sev_key] = 0
            bp["scalable_count"] = sum(1 for f in bp["files"] for r in summary_table if r["filename"] == f and r["total_area_hectare"] < 0.5)
            bp["area_ha"] = round(bp["area_ha"], 4)
            bp["area_mu"] = round(bp["area_mu"], 2)

        severity_summary: dict[str, dict] = {}
        for sev_name, sev_thresh, sev_desc in severity_order:
            count = sum(bp["severity"].get(sev_name, 0) for bp in by_pair.values())
            area = sum(bp["area_ha"] for bp in by_pair.values() if bp["severity"].get(sev_name, 0) > 0)
            severity_summary[sev_name] = {"count": count, "area_ha": round(area, 4), "threshold": sev_desc}

        by_spatial_type: list[dict] = []
        for key, bp in by_pair.items():
            if bp["conflict_count"] == 0:
                continue
            src, tgt = bp["source"], bp["target"]
            has_farmland = "farmland_redline" in (src, tgt)
            has_eco = "ecological_redline" in (src, tgt) or "ecological_space" in (src, tgt)
            has_urban = "urban" in src or "urban" in tgt
            if has_farmland:
                conflict_type = "管控底线冲突"
                coordination = "不可协调（涉及基本农田）"
            elif has_eco:
                conflict_type = "生态保护冲突"
                coordination = "需生态影响评估"
            else:
                conflict_type = "功能定位冲突"
                coordination = "可协调"
            by_spatial_type.append({
                "pair": key, "type": conflict_type, "coordination": coordination,
                "count": bp["conflict_count"], "area_ha": bp["area_ha"], "area_mu": bp["area_mu"],
                "files": bp["files"],
            })
        by_spatial_type.sort(key=lambda x: -x["area_ha"])

        by_severity: list[dict] = []
        for sev_name, sev_thresh, sev_desc in severity_order:
            count = severity_summary[sev_name]["count"]
            if count > 0:
                by_severity.append({"level": sev_name, "threshold": sev_desc, "count": count,
                    "area_ha": severity_summary[sev_name]["area_ha"]})

        per_criteria: list[dict] = []
        crit_pairs = by_pair.items()
        for key, bp in crit_pairs:
            if bp["conflict_count"] == 0:
                continue
            src, tgt = bp["source"], bp["target"]
            if "farmland_redline" in (src, tgt):
                per_criteria.append({
                    "criterion": "永久基本农田保护",
                    "standard": "禁止占用或破坏永久基本农田",
                    "judgment": "不通过" if bp["area_ha"] > 0 else "警告",
                    "detail": f"存在 {bp['conflict_count']} 处重叠，{bp['area_ha']} ha",
                    "basis": "《基本农田保护条例》第十七条",
                })
            if "ecological_redline" in (src, tgt):
                per_criteria.append({
                    "criterion": "生态保护红线",
                    "standard": "严禁改变生态保护红线内用地性质",
                    "judgment": "不通过" if bp["area_ha"] > 0 else "警告",
                    "detail": f"存在 {bp['conflict_count']} 处重叠，{bp['area_ha']} ha",
                    "basis": "《生态保护红线管理办法》",
                })
            if "urban_boundary" in (src, tgt):
                per_criteria.append({
                    "criterion": "城镇开发边界",
                    "standard": "开发建设不得超过城镇开发边界",
                    "judgment": "有条件通过" if bp["area_ha"] < 5 else "不通过",
                    "detail": f"存在 {bp['conflict_count']} 处越界，{bp['area_ha']} ha",
                    "basis": "《城镇开发边界管控办法》",
                })

        recommendations: list[dict] = []
        for item in by_spatial_type:
            rec = {"priority": len(recommendations) + 1, "pair": item["pair"], "type": item["type"],
                "area_affected_ha": item["area_ha"]}
            if "管控底线" in item["type"]:
                rec["recommendation"] = f"涉及 {item['pair']} 的基本农田重叠需调整城镇开发边界或优化农田布局，涉及面积 {item['area_ha']} ha"
                rec["suggested_action"] = "建议优先协调，若避让困难需按规定报国务院审批"
            elif "生态保护" in item["type"]:
                rec["recommendation"] = f"涉及 {item['pair']} 的生态保护冲突面积 {item['area_ha']} ha，需开展生态影响评估"
                rec["suggested_action"] = "建议编制生态影响评价报告，必要时申请调规"
            else:
                rec["recommendation"] = f"涉及 {item['pair']} 的功能重叠面积 {item['area_ha']} ha，可通过微调边界解决"
                rec["suggested_action"] = "建议在下一轮国土空间规划中调整相关边界线"
            recommendations.append(rec)
        if not recommendations:
            recommendations.append({"priority": 1, "pair": "无冲突", "type": "无",
                "area_affected_ha": 0,
                "recommendation": "当前数据对之间未发现空间冲突，可继续上传其他数据进行更多交叉分析",
                "suggested_action": ""})

        report_json = {
            "report_title": "三区三线冲突检测分析报告",
            "generated_at": datetime.now().isoformat(),
            "result_files": filenames,
            "analysis_filenames": analysis_filenames,
            "chapter_1_project_overview": {
                "analysis_date": today,
                "data_sources": available_cats,
                "data_filenames": data_filenames,
                "detection_purpose": "冲突检测",
                "coordinate_system": "EPSG:4326 (CGCS2000)",
            },
            "chapter_2_methods": {
                "technical_route": "数据预处理 → 空间叠加相交分析(Intersection) → 冲突图斑生成 → 面积计算 → 合规判定",
                "algorithms_used": ["intersection"],
                "software": "QGIS Python API + geopandas",
                "area_calculation": "pyproj 测地面积计算",
            },
            "chapter_3_conflict_results": {
                "summary_table": summary_table,
                "details": details,
                "by_category_pair": [
                    {
                        "pair_label": pair_key, "source_category": bp["source"],
                        "target_category": bp["target"],
                        "source_label": bp["source_label"], "target_label": bp["target_label"],
                        "conflict_count": bp["conflict_count"],
                        "area_ha": bp["area_ha"], "area_mu": bp["area_mu"],
                        "max_feature_area_ha": bp["max_ha"], "min_feature_area_ha": bp["min_ha"],
                        "severity_distribution": bp["severity"],
                        "scalable_count": bp["scalable_count"],
                        "files": bp["files"],
                    }
                    for pair_key, bp in by_pair.items()
                ],
                "severity_summary": severity_summary,
                "overall": {"conflict_count": overall_conflict_count,
                    "area_ha": round(overall_area_ha, 4), "area_mu": round(overall_area_mu, 2)},
            },
            "chapter_4_conflict_classification": {
                "management_boundary_conflicts": [
                    {"filename": f, "conflict_type": next((item["type"] for item in by_spatial_type if f in item["files"]), "空间冲突")}
                    for f in filenames
                ],
                "total_classified": len(filenames),
                "by_spatial_type": by_spatial_type,
                "by_severity": by_severity,
            },
            "chapter_5_compliance_conclusion": {
                "overall_result": "冲突" if overall_conflict_count > 0 else "无冲突",
                "conclusions": [
                    {"item": "总体冲突", "result": f"{overall_conflict_count} 个冲突斑块", "detail": f"总面积 {overall_area_ha:.2f} ha / {overall_area_mu:.2f} 亩" if overall_conflict_count > 0 else "各数据对之间未发现冲突"}
                ],
                "per_criteria": per_criteria,
            },
            "chapter_6_recommendations": recommendations,
        }

        import shutil
        for f in sorted(OUTPUTS_DIR.iterdir()):
            if f.is_file():
                dest = export_dir / f.name
                if not dest.exists():
                    shutil.copy2(f, dest)

        json_path = export_dir / f"冲突报告_{uid}.json"
        with open(json_path, "w", encoding="utf-8") as fp:
            json.dump(report_json, fp, ensure_ascii=False, indent=2)
        md_content = _build_markdown_report(report_json)
        md_path = export_dir / f"冲突报告_{uid}.md"
        with open(md_path, "w", encoding="utf-8") as fp:
            fp.write(md_content)

        try:
            latest_run = get_latest_run()
            run_id = latest_run["id"] if latest_run else None
            insert_export_record(run_id, report_name, str(export_dir), {
                "conflict_count": overall_conflict_count,
                "area_ha": round(overall_area_ha, 4),
                "area_mu": round(overall_area_mu, 2),
                "pairs": len(by_pair),
            })
        except Exception as db_err:
            logger.warning(f"[db] 保存导出记录失败: {db_err}")

        logger.info(f"[agent-tool] export_report 完成 → {export_dir}")
        return json.dumps({
            "success": True,
            "export_dir": str(export_dir),
            "report_name": report_name,
            "files": [json_path.name, md_path.name],
        }, ensure_ascii=False)

    elif tool_name == "clear_uploaded_data":
        total = 0
        for dir_path in SPACE_MAPPING.values():
            if dir_path.exists():
                for f in dir_path.iterdir():
                    if f.is_file():
                        f.unlink()
                        total += 1
        if OUTPUTS_DIR.exists():
            for f in OUTPUTS_DIR.iterdir():
                if f.is_file():
                    f.unlink()
                    total += 1
        return json.dumps({"success": True, "message": f"已清除 {total} 个文件"}, ensure_ascii=False)

    else:
        valid_tools = ["check_data_ready", "run_full_cross_detect", "run_pair_analysis", "get_analysis_results", "export_report", "clear_uploaded_data"]
        return json.dumps({"success": False, "error": f"未知工具: {tool_name}，可用: {valid_tools}"}, ensure_ascii=False)


@router.post("/agent-chat", response_model=AgentChatResponse)
async def agent_chat(request: AgentChatRequest):
    """AI Agent 对话：LLM 自主判断并调用工具完成用户需求"""
    function_calls_made: list[str] = []
    try:
        messages = [
            {"role": "system", "content": AGENT_SYSTEM_PROMPT},
        ]
        for h in request.history:
            role = h.get("role", "")
            content = h.get("content", "")
            if role in ("user", "assistant") and content:
                messages.append({"role": role, "content": content})
        messages.append({"role": "user", "content": request.message})

        async with httpx.AsyncClient(timeout=AGENT_TIMEOUT) as client:
            for iteration in range(MAX_AGENT_LOOP):
                payload = {
                    "model": settings.LM_STUDIO_MODEL,
                    "messages": messages,
                    "temperature": 0.3,
                }
                resp = await client.post(
                    f"{settings.LM_STUDIO_BASE_URL}/chat/completions",
                    json=payload,
                )
                resp.raise_for_status()
                data = resp.json()
                assistant_content = data["choices"][0]["message"]["content"] or ""

                logger.info(f"[agent-chat] LLM 返回 {len(assistant_content)} 字符, 前120字: {assistant_content[:120].replace(chr(10), ' ')}")

                func_match = re.search(r'<function>\s*(\S+?)\s*</function>', assistant_content)
                if not func_match:
                    # 小模型常只回复“正在执行…”却不带 <function> 标签，服务端兜底链式调用
                    if (
                        _user_wants_full_cross_detect(request.message)
                        and "run_full_cross_detect" not in function_calls_made
                        and "check_data_ready" in function_calls_made
                    ):
                        try:
                            ready_info = json.loads(
                                messages[-1]["content"].split("```json\n", 1)[1].split("\n```", 1)[0]
                            )
                        except (IndexError, json.JSONDecodeError, KeyError):
                            ready_info = {}
                        if ready_info.get("total_ready", 0) >= 2:
                            logger.info(
                                "[agent-chat] LLM 未调用 run_full_cross_detect，服务端自动链式执行"
                            )
                            chain_result = await _execute_agent_tool("run_full_cross_detect", {})
                            function_calls_made.append("run_full_cross_detect")
                            messages.append({
                                "role": "assistant",
                                "content": "<function>run_full_cross_detect</function>",
                            })
                            messages.append({
                                "role": "user",
                                "content": (
                                    "工具 run_full_cross_detect 执行完毕，结果如下：\n"
                                    f"```json\n{chain_result}\n```\n"
                                    "请根据结果向用户汇报冲突检测结论，不要再次调用工具。"
                                ),
                            })
                            continue

                    if (
                        iteration == 0
                        and _user_wants_full_cross_detect(request.message)
                        and not function_calls_made
                    ):
                        logger.info("[agent-chat] 首轮未调用工具，自动执行 check_data_ready")
                        check_result = await _execute_agent_tool("check_data_ready", {})
                        function_calls_made.append("check_data_ready")
                        messages.append({
                            "role": "assistant",
                            "content": "<function>check_data_ready</function>",
                        })
                        messages.append({
                            "role": "user",
                            "content": (
                                "工具 check_data_ready 执行完毕，结果如下：\n"
                                f"```json\n{check_result}\n```\n"
                                "若 total_ready>=2 请继续调用 run_full_cross_detect。"
                            ),
                        })
                        try:
                            ready_info = json.loads(check_result)
                        except json.JSONDecodeError:
                            ready_info = {}
                        if ready_info.get("total_ready", 0) >= 2:
                            chain_result = await _execute_agent_tool("run_full_cross_detect", {})
                            function_calls_made.append("run_full_cross_detect")
                            messages.append({
                                "role": "assistant",
                                "content": "<function>run_full_cross_detect</function>",
                            })
                            messages.append({
                                "role": "user",
                                "content": (
                                    "工具 run_full_cross_detect 执行完毕，结果如下：\n"
                                    f"```json\n{chain_result}\n```\n"
                                    "请根据结果向用户汇报，不要再次调用工具。"
                                ),
                            })
                        continue

                    logger.info("[agent-chat] 未检测到函数调用，直接返回文本")
                    return AgentChatResponse(reply=assistant_content, function_calls=function_calls_made)

                func_name = func_match.group(1).strip()
                args_match = re.search(r'<args>\s*(.*?)\s*</args>', assistant_content, re.DOTALL)
                args = {}
                if args_match:
                    try:
                        args = json.loads(args_match.group(1).strip())
                    except json.JSONDecodeError:
                        args = {}

                logger.info(f"[agent-chat] 迭代{iteration + 1}/{MAX_AGENT_LOOP} 调用: {func_name} args={args}")
                function_calls_made.append(func_name)

                tool_result = await _execute_agent_tool(func_name, args)

                messages.append({"role": "assistant", "content": assistant_content})
                follow_up = (
                    f"工具 {func_name} 执行完毕，结果如下：\n```json\n{tool_result}\n```\n"
                    "请根据结果向用户汇报。如需继续操作可调用其他工具，否则直接回复用户。"
                )
                if func_name == "check_data_ready" and _user_wants_full_cross_detect(request.message):
                    try:
                        ready_info = json.loads(tool_result)
                    except json.JSONDecodeError:
                        ready_info = {}
                    if ready_info.get("total_ready", 0) >= 2:
                        logger.info(
                            "[agent-chat] check_data_ready 后自动链式执行 run_full_cross_detect"
                        )
                        cross_result = await _execute_agent_tool("run_full_cross_detect", {})
                        function_calls_made.append("run_full_cross_detect")
                        follow_up += (
                            "\n\n已自动执行 run_full_cross_detect，结果如下：\n"
                            f"```json\n{cross_result}\n```\n"
                            "请直接向用户汇报全交叉检测结论，不要再次调用工具。"
                        )
                messages.append({"role": "user", "content": follow_up})

            return AgentChatResponse(
                reply="分析步骤较多，请精简需求或直接指定需要执行的操作。",
                function_calls=function_calls_made,
            )

    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"AI 服务请求失败: {str(e)}")
    except Exception as e:
        logger.error(f"[agent-chat] 异常: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Agent 对话失败: {str(e)}")
