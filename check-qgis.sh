#!/bin/bash
echo "🔍 检查QGIS环境"

# 检查QGIS是否安装
echo "检查QGIS安装..."
if command -v qgis >/dev/null 2>&1; then
    echo "✅ QGIS已安装: $(qgis --version 2>/dev/null || echo '版本信息不可用')"
else
    echo "❌ QGIS未安装，请访问 https://qgis.org 安装"
fi

# 检查Python QGIS绑定
echo "检查QGIS Python绑定..."
python3 -c "
try:
    import qgis.core
    print('✅ QGIS Python绑定正常')
    print('QGIS版本:', qgis.core.Qgis.QGIS_VERSION)
except ImportError as e:
    print('❌ QGIS Python绑定失败:', e)
    print('解决方案：')
    print('  Ubuntu/Debian: sudo apt install python3-qgis qgis-plugin-grass')
    print('  CentOS/RHEL: sudo yum install qgis-python')
    print('  macOS: brew install qgis')
"

# 检查GDAL等GIS库
echo "检查GIS库..."
python3 -c "
try:
    import geopandas as gpd
    import shapely
    import rasterio
    print('✅ GIS库正常:')
    print('  GeoPandas:', gpd.__version__)
    print('  Shapely:', shapely.__version__)
    print('  Rasterio:', rasterio.__version__)
except ImportError as e:
    print('❌ GIS库缺失:', e)
    print('安装命令: pip install geopandas shapely rasterio')
"
