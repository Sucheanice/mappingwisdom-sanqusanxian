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
import httpx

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


def build_qgis_code():
    """构建 QGIS 内联处理代码（扁平结构，避免脚本文件 segfault）"""
    system = platform.system()
    if system == "Windows":
        python_path = os.path.join(QGIS_INSTALL_PATH, "apps", "qgis-ltr", "python")
        plugins_path = os.path.join(python_path, "plugins")
    else:
        python_path = "/usr/share/qgis/python:/usr/lib/python3/dist-packages"
        plugins_path = "/usr/share/qgis/python/plugins:/usr/lib/qgis/plugins"

    qgis_base = QGIS_INSTALL_PATH.replace("\\", "/")
    return f'''
import sys, os, json

python_path = r"{python_path}"
plugins_path = r"{plugins_path}"
configured_base = r"{qgis_base}"

qgis_base = configured_base
for candidate in ['/usr', '/opt/qgis', '/usr/local/qgis']:
    lib_dir = os.path.join(candidate, 'lib')
    try:
        if os.path.isdir(lib_dir) and any(
            f.startswith('libqgis') for f in os.listdir(lib_dir)
            if os.path.isfile(os.path.join(lib_dir, f))
        ):
            qgis_base = candidate
            break
    except OSError:
        continue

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
    """获取 QGIS Python 解释器路径（跨平台）"""
    system = platform.system()
    
    if system == "Windows":
        candidates = [
            Path(QGIS_INSTALL_PATH) / "apps" / "Python312" / "python.exe",
            Path(QGIS_INSTALL_PATH) / "bin" / "python.exe",
            Path(QGIS_INSTALL_PATH) / "apps" / "Python39" / "python.exe",
        ]
    else:  # Linux/macOS
        # Ubuntu/Debian 安装的 python3-qgis 使用系统 Python
        candidates = [
            Path("/usr/bin/python3"),
            Path("/usr/bin/python"),
        ]
    
    for p in candidates:
        if p.exists():
            logger.info(f"[qgis] 找到 QGIS Python: {p}")
            return str(p)
    logger.warning(f"[qgis] 未找到 QGIS Python，使用默认: {candidates[0]}")
    return str(candidates[0])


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

    # 验证输出文件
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
            return {
                "success": True,
                "result": result.get("result"),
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

# 配置结果保留策略
MAX_RESULTS = 20  # 最多保留 20 个结果
MAX_AGE_DAYS = 7  # 超过 7 天的结果将被删除

@router.get("/results", response_model=list[AnalysisResult])
async def list_analysis_results():
    """获取空间分析结果文件列表，并自动清理过期文件"""
    try:
        # 每次获取列表时自动清理
        await cleanup_old_results()

        results = []
        if OUTPUTS_DIR.exists():
            for file_path in OUTPUTS_DIR.iterdir():
                if file_path.is_file() and file_path.suffix.lower() in ['.shp', '.geojson', '.json']:
                    stat = file_path.stat()
                    results.append(AnalysisResult(
                        filename=file_path.name,
                        size=stat.st_size,
                        modified_time=str(stat.st_mtime),
                        layer_type="analysis_result"
                    ))

        # 按修改时间倒序排序
        results.sort(key=lambda x: x.modified_time, reverse=True)
        return results
    except Exception as e:
        logger.error(f"获取分析结果列表失败: {str(e)}")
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

    # 超过最大数量限制的旧文件
    files_to_delete = files[MAX_RESULTS:]

    # 超过 7 天的文件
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
        return {"total_area_sqkm": 0, "feature_count": 0, "per_feature": []}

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
                    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                    output_filename = f"cross_{source}_{target}_{ts}.shp"
                    output_path = str(OUTPUTS_DIR / output_filename)

                    task_params = {
                        "task_type": "intersection",
                        "input_layer": path_a,
                        "overlay_layer": path_b,
                        "output_path": output_path,
                    }

                    qgis_result = await _execute_qgis(task_params)
                    pairs_executed += 1

                    conflict_count = 0
                    conflict_area_sqkm = 0.0
                    conflict_area_hectare = 0.0
                    conflict_area_mu = 0.0
                    status = "error"
                    reason = qgis_result.get("error", "QGIS 处理失败")

                    if qgis_result.get("success"):
                        output_path_shp = Path(output_path)
                        if not output_path_shp.exists():
                            reason = "QGIS 报告成功但输出文件未生成"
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
                            else:
                                status = "ok"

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
            "software": "QGIS Python API + geopandas",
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


def _build_markdown_report(report: dict) -> str:
    """将报告 JSON 转换为 Markdown 文本"""
    lines = []
    lines.append(f"# {report.get('report_title', '三区三线冲突检测分析报告')}")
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
    lines.append(f"- 分析工具：{methods.get('software', 'QGIS + geopandas')}")
    lines.append(f"- 面积计算：{methods.get('area_calculation', 'pyproj 测地面积计算')}")
    lines.append("")
    lines.append("## 三、冲突检测结果")
    lines.append("")
    lines.append("| 文件名 | 冲突斑块数 | 总面积(km²) | 总面积(ha) | 总面积(亩) |")
    lines.append("|--------|-----------|------------|-----------|----------|")
    for row in report.get("chapter_3_conflict_results", {}).get("summary_table", []):
        lines.append(
            f"| {row.get('filename', '')} | {row.get('conflict_count', 0)} "
            f"| {row.get('total_area_sqkm', 0)} | {row.get('total_area_hectare', 0)} "
            f"| {row.get('total_area_mu', 0)} |"
        )
    lines.append("")
    lines.append("## 四、冲突分类")
    for item in report.get("chapter_4_conflict_classification", {}).get("management_boundary_conflicts", []):
        lines.append(f"- {item.get('filename', '')}：{item.get('conflict_type', '')}")
    lines.append("")
    lines.append("## 五、合规性审查结论")
    conclusion = report.get("chapter_5_compliance_conclusion", {})
    lines.append(f"**综合结论：{conclusion.get('overall_result', 'pending')}**")
    for c in conclusion.get("conclusions", []):
        lines.append(f"- {c.get('item', '')}：{c.get('result', '')} — {c.get('detail', '')}")
    lines.append("")
    lines.append("## 六、建议与处置方案")
    for r in report.get("chapter_6_recommendations", []):
        lines.append(f"- {r}")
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
