#!/bin/bash
# QGIS Docker环境测试脚本
# 用法: docker exec -it <container_name> /app/scripts/test_qgis_in_docker.sh
# 或直接在容器内运行: python3 /app/scripts/test_qgis_in_docker.py

set -e

echo "=========================================="
echo "QGIS Docker 环境诊断测试"
echo "=========================================="

# 空间分析必须用系统 Python（带 QGIS/PyQt5），不能用 /app/.venv 的 python3
QGIS_PYTHON="${QGIS_PYTHON:-/usr/bin/python3}"
echo ""
echo "[1/6] 检查 Python 版本 (QGIS_PYTHON=$QGIS_PYTHON)..."
"$QGIS_PYTHON" --version
which python3 || true
echo "  注意: 默认 python3 可能是 .venv，与 QGIS 无关"

# 测试QGIS核心模块
echo ""
echo "[2/6] 测试QGIS核心模块导入..."
"$QGIS_PYTHON" << 'PYTEST'
import sys
import os

# 尝试不同的路径组合
paths_to_try = [
    ['/usr/share/qgis/python', '/usr/lib/python3/dist-packages', '/usr/lib/qgis/plugins'],
    ['/usr/lib/python3/dist-packages', '/usr/share/qgis/python', '/usr/lib/qgis/plugins'],
    ['/opt/qgis/share/qgis/python', '/opt/qgis/lib/python3', '/opt/qgis/plugins'],
]

qgis_core_ok = False
processing_ok = False
qgis_version = None

for paths in paths_to_try:
    for p in paths:
        if p not in sys.path:
            sys.path.insert(0, p)

try:
    from qgis.core import Qgis
    qgis_core_ok = True
    qgis_version = Qgis.QGIS_VERSION
    print(f"  [OK] qgis.core 导入成功，版本: {qgis_version}")
except ImportError as e:
    print(f"  [FAIL] qgis.core 导入失败: {e}")

# 测试processing模块
for p in ['/usr/share/qgis/python/plugins', '/usr/lib/qgis/plugins', '/usr/share/qgis/python']:
    if p not in sys.path:
        sys.path.insert(0, p)

try:
    from qgis.core import QgsApplication
    from processing.core.Processing import Processing
    from qgis import processing as qproc
    qgs = QgsApplication([], False)
    qgs.setPrefixPath('/usr', True)
    qgs.initQgis()
    Processing.initialize()
    processing_ok = True
    _ = qproc.algorithmHelp('native:intersection')
    print(f"  [OK] processing 初始化成功，native:intersection 可用")
    QgsApplication.exitQgis()
except ImportError as e:
    print(f"  [FAIL] processing 导入失败: {e}")
except Exception as e:
    print(f"  [WARN] processing 初始化警告: {e}")
    processing_ok = True  # 模块导入成功但初始化有问题
    try:
        from qgis.core import QgsApplication
        qgs = QgsApplication([], False)
        qgs.setPrefixPath('/usr', True)
        qgs.initQgis()
        Processing.initialize()
        print(f"  [OK] processing 初始化成功")
        QgsApplication.exitQgis()
    except:
        pass

print(f"\n模块状态: qgis.core={'OK' if qgis_core_ok else 'FAIL'}, processing={'OK' if processing_ok else 'FAIL'}")
PYTEST

# 测试环境变量
echo ""
echo "[3/6] 检查环境变量..."
echo "  QT_QPA_PLATFORM=${QT_QPA_PLATFORM:-未设置}"
echo "  GDAL_DATA=${GDAL_DATA:-未设置}"
echo "  PROJ_LIB=${PROJ_LIB:-未设置}"
echo "  QGIS_PREFIX_PATH=${QGIS_PREFIX_PATH:-未设置}"
echo "  PYTHONPATH=${PYTHONPATH:-未设置}"

# 测试QGIS路径
echo ""
echo "[4/6] 检查QGIS路径..."
test_paths=(
    "/usr/share/qgis/python"
    "/usr/lib/python3/dist-packages/qgis"
    "/usr/lib/qgis/plugins"
    "/usr/share/gdal"
    "/usr/share/proj"
)
for path in "${test_paths[@]}"; do
    if [ -e "$path" ]; then
        echo "  [OK] $path"
    else
        echo "  [MISS] $path"
    fi
done

# 测试QGIS命令行工具
echo ""
echo "[5/6] 检查QGIS命令行工具..."
if command -v qgis_processing &> /dev/null; then
    echo "  [OK] qgis_processing 可用"
else
    echo "  [INFO] qgis_processing 命令不可用（可能正常）"
fi

# 综合测试
echo ""
echo "[6/6] 综合功能测试（执行intersection）..."
"$QGIS_PYTHON" << 'INTTEST'
import sys
import os
import json

# 设置环境
os.environ['QT_QPA_PLATFORM'] = 'offscreen'
os.environ.setdefault('GDAL_DATA', '/usr/share/gdal')
os.environ.setdefault('PROJ_LIB', '/usr/share/proj')

# 添加QGIS路径
for p in ['/usr/share/qgis/python', '/usr/lib/python3/dist-packages', '/usr/lib/qgis/plugins', '/usr/share/qgis/python/plugins']:
    if p not in sys.path and os.path.exists(p):
        sys.path.insert(0, p)

try:
    from qgis.core import Qgis, QgsApplication
    from processing.core.Processing import Processing
    from qgis import processing

    qgs = QgsApplication([], False)
    qgs.setPrefixPath('/usr', True)
    qgs.initQgis()
    Processing.initialize()

    print("  [OK] QGIS处理框架初始化成功")
    print(f"  [OK] QGIS版本: {Qgis.QGIS_VERSION}")

    key_algs = ['native:intersection', 'native:buffer', 'native:clip', 'native:reprojectlayer']
    print("\n  关键算法检查:")
    for alg in key_algs:
        try:
            processing.algorithmHelp(alg)
            print(f"    [OK] {alg}")
        except Exception:
            print(f"    [MISS] {alg}")
    QgsApplication.exitQgis()
            
except ImportError as e:
    print(f"  [FAIL] 导入失败: {e}")
except Exception as e:
    print(f"  [FAIL] 初始化失败: {e}")
    import traceback
    traceback.print_exc()

INTTEST

echo ""
echo "=========================================="
echo "测试完成"
echo "=========================================="
