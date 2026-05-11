
import sys
import os
import json

# 必须在导入 qgis 前添加插件路径，否则 processing 插件无法加载
qgis_base = r"E:/Program Files/QGIS 3.44.9"
python_path = os.path.join(qgis_base, "apps", "qgis-ltr", "python")
plugins_path = os.path.join(python_path, "plugins")
sys.path.insert(0, python_path)
sys.path.insert(0, plugins_path)

from qgis.core import QgsApplication, QgsProcessingContext, QgsProcessingFeedback

def setup_qgis():
    """初始化 QGIS 环境"""
    if os.name == "nt":
        plugin_path = qgis_base + r"\apps\qgis-ltr\plugins"
    else:
        plugin_path = qgis_base + "/apps/qgis-ltr/plugins"
    os.environ['QGIS_PLUGINPATH'] = plugin_path

    qgs = QgsApplication([], False)
    qgs.setPrefixPath(qgis_base, True)
    qgs.initQgis()

    # 初始化 processing 插件
    from processing.core.Processing import Processing
    Processing.initialize()

    return qgs

def run_processing_task(task_params):
    """执行空间分析任务"""
    try:
        qgs = setup_qgis()

        from qgis import processing

        context = QgsProcessingContext()
        feedback = QgsProcessingFeedback()

        task_type = task_params.get("task_type", "")
        if task_type == "buffer":
            result = run_buffer_analysis(task_params, processing, context, feedback)
        elif task_type == "clip":
            result = run_clip_analysis(task_params, processing, context, feedback)
        elif task_type == "intersection":
            result = run_intersection_analysis(task_params, processing, context, feedback)
        elif task_type == "union":
            result = run_union_analysis(task_params, processing, context, feedback)
        elif task_type == "dissolve":
            result = run_dissolve_analysis(task_params, processing, context, feedback)
        elif task_type == "spatial_join":
            result = run_spatial_join(task_params, processing, context, feedback)
        else:
            raise ValueError(f"不支持的任务类型: {task_type}")

        QgsApplication.exitQgis()

        return {
            "success": True,
            "result": result,
            "message": "空间分析完成"
        }

    except Exception as e:
        try:
            QgsApplication.exitQgis()
        except:
            pass

        return {
            "success": False,
            "error": str(e),
            "message": "空间分析失败"
        }

def run_buffer_analysis(params, processing, context, feedback):
    input_layer = params.get("input_layer")
    distance = params.get("distance", 100)
    output_path = params.get("output_path")
    
    # 先投影到 EPSG:3857（米单位），做缓冲，再投影回 EPSG:4326
    reprojected = processing.run("native:reprojectlayer", {
        'INPUT': input_layer,
        'TARGET_CRS': 'EPSG:3857',
        'OUTPUT': 'memory:'
    }, context=context, feedback=feedback)
    
    buffered = processing.run("native:buffer", {
        'INPUT': reprojected['OUTPUT'],
        'DISTANCE': distance,
        'SEGMENTS': 10,
        'OUTPUT': 'memory:'
    }, context=context, feedback=feedback)
    
    return processing.run("native:reprojectlayer", {
        'INPUT': buffered['OUTPUT'],
        'TARGET_CRS': 'EPSG:4326',
        'OUTPUT': output_path
    }, context=context, feedback=feedback)

def run_clip_analysis(params, processing, context, feedback):
    input_layer = params.get("input_layer")
    overlay_layer = params.get("overlay_layer")
    output_path = params.get("output_path")
    return processing.run("native:clip", {'INPUT': input_layer, 'OVERLAY': overlay_layer, 'OUTPUT': output_path}, context=context, feedback=feedback)

def run_intersection_analysis(params, processing, context, feedback):
    input_layer = params.get("input_layer")
    overlay_layer = params.get("overlay_layer")
    output_path = params.get("output_path")
    return processing.run("native:intersection", {'INPUT': input_layer, 'OVERLAY': overlay_layer, 'OUTPUT': output_path}, context=context, feedback=feedback)

def run_union_analysis(params, processing, context, feedback):
    input_layer = params.get("input_layer")
    overlay_layer = params.get("overlay_layer")
    output_path = params.get("output_path")
    return processing.run("native:union", {'INPUT': input_layer, 'OVERLAY': overlay_layer, 'OUTPUT': output_path}, context=context, feedback=feedback)

def run_dissolve_analysis(params, processing, context, feedback):
    input_layer = params.get("input_layer")
    field = params.get("field")
    output_path = params.get("output_path")
    return processing.run("native:dissolve", {'INPUT': input_layer, 'FIELD': field, 'OUTPUT': output_path}, context=context, feedback=feedback)

def run_spatial_join(params, processing, context, feedback):
    input_layer = params.get("input_layer")
    overlay_layer = params.get("overlay_layer")  # 与前端参数名一致
    predicate = params.get("predicate", [0])  # 0 = intersects
    output_path = params.get("output_path")
    return processing.run("native:joinattributesbylocation", {
        'INPUT': input_layer,
        'JOIN': overlay_layer,
        'PREDICATE': predicate,
        'OUTPUT': output_path
    }, context=context, feedback=feedback)

if __name__ == "__main__":
    if len(sys.argv) > 1:
        task_params = json.loads(sys.argv[1])
        result = run_processing_task(task_params)
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(json.dumps({"success": False, "error": "未提供任务参数"}))
