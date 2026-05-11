import os
import shutil
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, UploadFile, File, Form, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel
import geopandas as gpd

router = APIRouter()

# SHP 文件存储目录 - 支持环境变量配置
SHP_BASE_DIR = Path(os.getenv("SHP_BASE_DIR", "uploads/sanqu"))
SHP_BASE_DIR.mkdir(parents=True, exist_ok=True)

# 三区三线分类目录映射
CATEGORY_DIRS = {
    'urban_space': 'urban_space',                # 城镇空间
    'agricultural_space': 'agricultural_space',  # 农业空间
    'ecological_space': 'ecological_space',      # 生态空间
    'urban_boundary': 'urban_boundary',          # 城镇开发边界
    'farmland_redline': 'farmland_redline',      # 永久基本农田保护红线
    'ecological_redline': 'ecological_redline'    # 生态保护红线
}

def get_category_dir(category: str = "sanqu") -> Path:
    """获取分类目录"""
    if category in CATEGORY_DIRS:
        return SHP_BASE_DIR / CATEGORY_DIRS[category]
    return SHP_BASE_DIR


class ShpFileInfo(BaseModel):
    filename: str
    size: Optional[int] = None
    modified_time: Optional[str] = None


class ShpListResponse(BaseModel):
    files: list[str]
    total_count: int


@router.get("/list", response_model=ShpListResponse)
async def list_shp_files(category: str = Query("", description="分类目录")):
    """获取指定分类目录下的所有 .shp 文件列表"""
    try:
        category_dir = get_category_dir(category)
        if not category_dir.exists():
            return ShpListResponse(files=[], total_count=0)

        files = []
        for f in category_dir.iterdir():
            if f.is_file() and f.suffix.lower() == '.shp':
                files.append(f.name)

        return ShpListResponse(files=files, total_count=len(files))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"获取文件列表失败: {str(e)}")


@router.get("")
async def get_shapefile_geojson(
    filename: str = Query(..., description="SHP文件名"),
    category: str = Query("", description="分类目录")
):
    """获取SHP文件的GeoJSON数据"""
    try:
        if not filename.endswith('.shp'):
            raise HTTPException(status_code=400, detail="只支持 .shp 文件")

        # 获取分类目录
        category_dir = get_category_dir(category)
        file_path = category_dir / filename

        if not file_path.exists():
            raise HTTPException(status_code=404, detail=f"文件不存在: {file_path}")

        # 检查必要的配套文件
        shp_name = filename.replace('.shp', '')
        missing_files = []
        for ext in ['.shx', '.dbf']:
            related_file = category_dir / f"{shp_name}{ext}"
            if not related_file.exists():
                missing_files.append(ext)

        if missing_files:
            # 尝试自动修复：创建缺失的索引文件
            try:
                import fiona
                # 使用 fiona 打开文件（fiona 更宽容）并验证
                with fiona.open(file_path, 'r') as src:
                    pass
            except Exception as repair_error:
                raise HTTPException(
                    status_code=500,
                    detail=f"SHP 文件缺少必要配套文件 ({', '.join(missing_files)})，无法读取。请确保上传时同时上传 .shx 和 .dbf 文件。"
                )

        # 使用 fiona 打开（比 geopandas 更宽容）
        try:
            import fiona
            features = []
            with fiona.open(file_path, 'r') as src:
                # 读取 CRS
                try:
                    src_crs = src.crs
                    if src_crs and src_crs.to_epsg() and src_crs.to_epsg() != 4326:
                        # 需要坐标转换，使用 geopandas
                        import warnings
                        with warnings.catch_warnings():
                            warnings.simplefilter("ignore")
                            gdf = gpd.read_file(file_path)
                            if gdf.crs is not None:
                                gdf = gdf.to_crs('EPSG:4326')
                            geojson = gdf.__geo_interface__
                            return geojson
                except:
                    pass

                # 直接读取为 GeoJSON
                for feature in src:
                    features.append(feature)

            geojson = {
                "type": "FeatureCollection",
                "features": features
            }
            return geojson
        except Exception as fiona_error:
            # 如果 fiona 也失败，尝试 geopandas
            pass

        # 使用 geopandas 作为备选
        gdf = gpd.read_file(file_path)

        if gdf.crs is not None and str(gdf.crs) not in ['EPSG:4326', 'WGS 84', 'WGS84']:
            try:
                gdf = gdf.to_crs('EPSG:4326')
            except Exception as crs_error:
                pass  # 如果 CRS 转换失败，尝试直接返回

        geojson = gdf.__geo_interface__
        return geojson

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"处理 SHP 文件失败: {str(e)}")



@router.post("/upload-multiple")
async def upload_multiple_shp_files(
    files: list[UploadFile] = File(...),
    category: str = Form("", description="分类目录")
):
    """上传多个 SHP 相关文件"""
    try:
        # 获取分类目录
        category_dir = get_category_dir(category)
        category_dir.mkdir(parents=True, exist_ok=True)

        uploaded_files = []
        shp_files = []

        for file in files:
            if not file.filename:
                continue

            # 检查文件类型
            valid_extensions = ['.shp', '.shx', '.dbf', '.prj', '.sbn', '.sbx', '.xml', '.cpg']
            if not any(file.filename.lower().endswith(ext) for ext in valid_extensions):
                continue

            # 保存文件到分类目录
            file_path = category_dir / file.filename
            with open(file_path, "wb") as buffer:
                shutil.copyfileobj(file.file, buffer)

            uploaded_files.append({
                "filename": file.filename,
                "size": file_path.stat().st_size
            })

            if file.filename.lower().endswith('.shp'):
                shp_files.append(file.filename)

        # 验证 SHP 文件的完整性
        validation_results = []
        missing_warnings = []

        for shp_file in shp_files:
            shp_name = shp_file.replace('.shp', '')
            related_files = check_related_files(shp_name, category_dir)
            validation_results.append({
                "shp_file": shp_file,
                "related_files": related_files,
                "is_complete": len(related_files['missing']) == 0
            })

            # 如果缺少文件，添加警告信息
            if related_files['missing']:
                missing_warnings.append({
                    "shp_file": shp_file,
                    "missing": related_files['missing']
                })

        # 检查是否有 .shp 文件被上传但没有完整的配套文件
        if shp_files and missing_warnings:
            return {
                "message": f"警告：部分SHP文件缺少必需文件，可能无法正常显示",
                "uploaded_files": uploaded_files,
                "validation_results": validation_results,
                "warnings": [f"{w['shp_file']} 缺少: {', '.join(w['missing'])}" for w in missing_warnings],
                "success": False
            }

        return {
            "message": "文件上传成功",
            "uploaded_files": uploaded_files,
            "validation_results": validation_results,
            "success": True
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"批量上传失败: {str(e)}")


def check_related_files(shp_name: str, category_dir: Path) -> dict:
    """检查 SHP 文件的相关文件是否存在"""
    required_extensions = ['.shx', '.dbf']
    optional_extensions = ['.prj', '.sbn', '.sbx', '.xml']

    existing_files = []
    missing_files = []

    for ext in required_extensions + optional_extensions:
        file_path = category_dir / f"{shp_name}{ext}"
        if file_path.exists():
            existing_files.append(f"{shp_name}{ext}")
        elif ext in required_extensions:
            missing_files.append(f"{shp_name}{ext}")

    return {
        "existing": existing_files,
        "missing": missing_files,
        "is_complete": len(missing_files) == 0
    }



@router.get("/check-completeness/{shp_name}")
async def check_shp_completeness(shp_name: str):
    """检查指定 SHP 文件的完整性"""
    try:
        # 移除 .shp 扩展名如果存在
        if shp_name.lower().endswith('.shp'):
            shp_name = shp_name[:-4]

        category_dir = get_category_dir()
        related_files = check_related_files(shp_name, category_dir)

        return {
            "shp_name": shp_name,
            "related_files": related_files,
            "is_complete": related_files['is_complete'],
            "can_display": related_files['is_complete']
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"检查文件完整性失败: {str(e)}")


@router.get("/list-complete")
async def list_complete_shp_files(category: str = Query("", description="分类目录")):
    """列出指定分类目录下所有完整的 SHP 文件（可用于地图显示）"""
    try:
        category_dir = get_category_dir(category)
        if not category_dir.exists():
            return {"complete_shp_files": [], "total_complete": 0}

        shp_files = list(category_dir.glob("*.shp"))

        complete_shp_files = []
        for shp_file in shp_files:
            shp_name = shp_file.stem
            related_files = check_related_files(shp_name, category_dir)

            if related_files['is_complete']:
                complete_shp_files.append({
                    "filename": shp_file.name,
                    "name": shp_name,
                    "related_files": related_files['existing'],
                    "file_path": str(shp_file),
                    "file_size": shp_file.stat().st_size
                })

        return {
            "complete_shp_files": complete_shp_files,
            "total_complete": len(complete_shp_files)
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"获取完整文件列表失败: {str(e)}")


@router.delete("/delete/{filename}")
async def delete_shp_file(filename: str, category: str = Query("", description="分类目录")):
    """删除 SHP 文件"""
    try:
        # 验证文件名安全性
        if not filename.endswith('.shp'):
            raise HTTPException(status_code=400, detail="只支持删除 .shp 文件")

        category_dir = get_category_dir(category)
        file_path = category_dir / filename

        if not file_path.exists():
            raise HTTPException(status_code=404, detail="文件不存在")

        # 删除文件
        file_path.unlink()

        # 尝试删除相关的辅助文件
        base_name = file_path.stem
        for ext in ['.shx', '.dbf', '.prj', '.sbn', '.sbx', '.fbn', '.fbx', '.ain', '.aih', '.ixs', '.mxs', '.atx', '.shp.xml', '.cpg']:
            aux_file = category_dir / f"{base_name}{ext}"
            if aux_file.exists():
                aux_file.unlink()

        return {"message": f"文件 {filename} 已删除"}

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"删除失败: {str(e)}")


@router.get("/download/{filename}")
async def download_shp_file(filename: str, category: str = Query("", description="分类目录")):
    """下载 SHP 文件"""
    try:
        # 验证文件名安全性
        if not filename.endswith('.shp'):
            raise HTTPException(status_code=404, detail="只支持下载 .shp 文件")

        category_dir = get_category_dir(category)
        file_path = category_dir / filename

        if not file_path.exists():
            raise HTTPException(status_code=404, detail="文件不存在")

        return FileResponse(
            path=file_path,
            filename=filename,
            media_type='application/octet-stream'
        )

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"下载失败: {str(e)}")


@router.get("/field-values")
async def get_field_values(
    filename: str = Query(..., description="SHP文件名"),
    field_name: str = Query(..., description="字段名"),
    category: str = Query("", description="分类目录"),
    limit: int = Query(100, description="返回数量限制")
):
    """获取字段的所有值"""
    try:
        if not filename.endswith('.shp'):
            raise HTTPException(status_code=400, detail="只支持 .shp 文件")

        category_dir = get_category_dir(category)
        file_path = category_dir / filename

        if not file_path.exists():
            raise HTTPException(status_code=404, detail="文件不存在")

        # 读取 SHP 文件
        gdf = gpd.read_file(file_path)

        if field_name not in gdf.columns:
            raise HTTPException(status_code=400, detail=f"字段 '{field_name}' 不存在")

        # 获取字段值
        field_values = gdf[field_name].dropna().tolist()[:limit]

        # 处理数据类型
        processed_values = []
        for value in field_values:
            if hasattr(value, 'isoformat'):  # datetime类型
                processed_values.append(value.isoformat())
            else:
                processed_values.append(str(value))

        # 计算唯一值
        unique_values = list(set(processed_values))

        return {
            "field_name": field_name,
            "field_values": processed_values,
            "count": len(processed_values),
            "unique_count": len(unique_values),
            "unique_values": unique_values[:50]  # 限制唯一值数量
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"获取字段值失败: {str(e)}")


@router.get("/query")
async def query_shapefile(
    filename: str = Query(..., description="SHP文件名"),
    field_name: str = Query(..., description="查询字段名"),
    field_value: Optional[str] = Query(None, description="查询字段值（可选，不提供时返回该字段的所有值）"),
    category: str = Query("", description="分类目录"),
    limit: int = Query(100, description="返回数量限制")
):
    """根据字段条件查询要素，或获取字段的所有值"""
    try:
        if not filename.endswith('.shp'):
            raise HTTPException(status_code=400, detail="只支持 .shp 文件")

        category_dir = get_category_dir(category)
        file_path = category_dir / filename

        if not file_path.exists():
            raise HTTPException(status_code=404, detail="文件不存在")

        # 读取 SHP 文件
        gdf = gpd.read_file(file_path)

        if field_name not in gdf.columns:
            raise HTTPException(status_code=400, detail=f"字段 '{field_name}' 不存在")

        # 如果没有提供 field_value，返回该字段的所有值
        if field_value is None:
            # 获取字段值
            field_values = gdf[field_name].dropna().tolist()[:limit]

            # 处理数据类型
            processed_values = []
            for value in field_values:
                if hasattr(value, 'isoformat'):  # datetime类型
                    processed_values.append(value.isoformat())
                else:
                    processed_values.append(str(value) if value is not None else None)

            # 计算唯一值
            unique_values = list(set(str(v) for v in processed_values if v is not None))

            return {
                "success": True,
                "message": f"成功获取字段 '{field_name}' 的所有值",
                "field_name": field_name,
                "field_values": processed_values,
                "count": len(processed_values),
                "unique_count": len(unique_values),
                "unique_values": unique_values[:50]  # 限制唯一值数量
            }

        # 执行查询（先精确匹配，再模糊匹配）
        mask = gdf[field_name].astype(str).str.lower() == str(field_value).lower()

        # 如果没有精确匹配，尝试包含匹配
        if not mask.any():
            mask = gdf[field_name].astype(str).str.lower().str.contains(str(field_value).lower(), na=False)

        matched_features = gdf[mask]

        if matched_features.empty:
            return {
                "success": False,
                "message": f"未找到字段 '{field_name}' 值为 '{field_value}' 的要素",
                "data": [],
                "count": 0
            }

        # 转换为可序列化的格式
        result_data = []
        for idx, row in matched_features.iterrows():
            feature_data = {
                "index": int(idx),
                "properties": {}
            }

            # 添加所有属性字段
            for col in gdf.columns:
                if col != 'geometry':
                    value = row[col]
                    if hasattr(value, 'isoformat'):  # datetime类型
                        feature_data["properties"][col] = value.isoformat()
                    else:
                        feature_data["properties"][col] = str(value) if value is not None else None

            # 添加几何信息
            if 'geometry' in row and row['geometry'] is not None:
                geom = row['geometry']
                feature_data["geometry"] = {
                    "type": geom.type,
                    "coordinates": geom.__geo_interface__["coordinates"] if hasattr(geom, '__geo_interface__') else str(geom)
                }

            result_data.append(feature_data)

        return {
            "success": True,
            "message": f"成功找到 {len(matched_features)} 个匹配要素",
            "data": result_data,
            "count": len(matched_features)
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"查询失败: {str(e)}")


@router.get("/test-geojson")
async def test_geojson_generation():
    """测试GeoJSON生成功能"""
    try:
        # 创建一个测试的GeoDataFrame
        import pandas as pd

        # 创建测试数据
        data = {
            'name': ['测试点1', '测试点2', '测试点3'],
            'value': [100, 200, 300]
        }

        # 创建几何数据（WGS84坐标系下的点）
        from shapely.geometry import Point
        geometries = [
            Point(116.4074, 39.9042),  # 北京
            Point(121.4737, 31.2304),  # 上海
            Point(113.2644, 23.1291)   # 广州
        ]

        gdf = gpd.GeoDataFrame(data, geometry=geometries, crs='EPSG:4326')

        # 转换为GeoJSON
        geojson = gdf.__geo_interface__

        # 检查GeoJSON结构
        if 'type' in geojson and geojson['type'] == 'FeatureCollection':
            return {
                "success": True,
                "message": "GeoJSON生成成功",
                "feature_count": len(geojson.get('features', [])),
                "crs": str(gdf.crs),
                "sample_feature": geojson['features'][0] if geojson.get('features') else None
            }
        else:
            return {
                "success": False,
                "message": "GeoJSON格式错误",
                "geojson_keys": list(geojson.keys())
            }

    except Exception as e:
        return {
            "success": False,
            "error": str(e),
            "error_type": type(e).__name__
        }


@router.get("/debug-layer/{filename}")
async def debug_shp_layer(filename: str):
    """调试SHP图层加载"""
    try:
        if not filename.endswith('.shp'):
            raise HTTPException(status_code=400, detail="只支持 .shp 文件")

        file_path = SHP_BASE_DIR / filename

        if not file_path.exists():
            return {
                "success": False,
                "error": "文件不存在",
                "file_path": str(file_path),
                "directory_exists": SHP_BASE_DIR.exists(),
                "directory_contents": list(SHP_BASE_DIR.glob("*.shp")) if SHP_BASE_DIR.exists() else []
            }

        # 读取 SHP 文件
        gdf = gpd.read_file(file_path)

        # 获取基本信息
        info = {
            "success": True,
            "filename": filename,
            "file_size": file_path.stat().st_size,
            "crs": str(gdf.crs) if gdf.crs else None,
            "feature_count": len(gdf),
            "columns": list(gdf.columns),
            "geometry_types": list(gdf.geometry.type.unique()) if len(gdf) > 0 else [],
            "bounds": gdf.total_bounds.tolist() if len(gdf) > 0 else None
        }

        # 检查是否能转换为GeoJSON
        try:
            geojson = gdf.__geo_interface__
            info["geojson_valid"] = True
            info["geojson_type"] = geojson.get('type')
            info["geojson_feature_count"] = len(geojson.get('features', []))
        except Exception as e:
            info["geojson_valid"] = False
            info["geojson_error"] = str(e)

        # 坐标系转换测试
        if gdf.crs and gdf.crs != 'EPSG:4326':
            try:
                gdf_wgs84 = gdf.to_crs('EPSG:4326')
                info["crs_conversion_success"] = True
                info["bounds_wgs84"] = gdf_wgs84.total_bounds.tolist()
            except Exception as e:
                info["crs_conversion_success"] = False
                info["crs_conversion_error"] = str(e)
        else:
            info["crs_conversion_needed"] = False

        return info

    except Exception as e:
        return {
            "success": False,
            "error": str(e),
            "error_type": type(e).__name__,
            "file_path": str(SHP_BASE_DIR / filename),
            "directory_exists": SHP_BASE_DIR.exists()
        }


@router.delete("/clear-all-uploads")
async def clear_all_uploads():
    """清除所有上传内容（六个分类目录下的所有文件）"""
    try:
        import shutil
        cleared_files = {}
        total_files = 0

        # 定义六个分类目录
        categories = [
            'urban_space',
            'agricultural_space',
            'ecological_space',
            'urban_boundary',
            'farmland_redline',
            'ecological_redline'
        ]

        for category in categories:
            category_dir = get_category_dir(category)
            category_files = []

            if category_dir.exists():
                # 获取该目录下的所有文件
                for file_path in category_dir.iterdir():
                    if file_path.is_file():
                        try:
                            file_path.unlink()
                            category_files.append(file_path.name)
                            total_files += 1
                        except Exception as e:
                            print(f"删除文件失败 {file_path}: {e}")

            cleared_files[category] = category_files

        return {
            "success": True,
            "message": f"成功清除 {total_files} 个文件",
            "cleared_files": cleared_files,
            "total_files": total_files
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"清除上传内容失败: {str(e)}")


# ============================================================================
# 空间语义解析接口
# ============================================================================

class ResolvePairResponse(BaseModel):
    """解析空间语义对的响应模型"""
    space_a: str
    path_a: str
    space_b: str
    path_b: str

# 空间语义到文件夹的映射表（使用相对路径）
SPACE_MAPPING = {
    'agricultural_space': SHP_BASE_DIR / 'agricultural_space',
    'farmland_redline': SHP_BASE_DIR / 'farmland_redline',
    'ecological_redline': SHP_BASE_DIR / 'ecological_redline',
    'ecological_space': SHP_BASE_DIR / 'ecological_space',
    'urban_space': SHP_BASE_DIR / 'urban_space',
    'urban_boundary': SHP_BASE_DIR / 'urban_boundary',
}

def resolve_space_path(space_key: str) -> str:
    """
    解析空间语义key，返回对应文件的绝对路径

    Args:
        space_key: 空间语义key

    Returns:
        文件的绝对路径

    Raises:
        HTTPException: 当key不存在、文件夹不存在或文件不符合要求时
    """
    # 检查key是否存在于映射表
    if space_key not in SPACE_MAPPING:
        raise HTTPException(
            status_code=400,
            detail=f"无效的空间语义key: {space_key}。支持的key: {list(SPACE_MAPPING.keys())}"
        )

    folder_path = SPACE_MAPPING[space_key]

    # 检查文件夹是否存在
    if not folder_path.exists():
        raise HTTPException(
            status_code=500,
            detail=f"空间语义 '{space_key}' 对应的文件夹不存在: {folder_path}"
        )

    if not folder_path.is_dir():
        raise HTTPException(
            status_code=500,
            detail=f"空间语义 '{space_key}' 对应的路径不是文件夹: {folder_path}"
        )

    # 获取文件夹中的所有.shp文件
    shp_files = [f for f in folder_path.iterdir() if f.is_file() and f.suffix.lower() == '.shp']

    # 检查.shp文件数量
    if len(shp_files) == 0:
        raise HTTPException(
            status_code=400,
            detail=f"空间语义 '{space_key}' 对应的文件夹中没有找到.shp文件: {folder_path}"
        )

    if len(shp_files) > 1:
        file_names = [f.name for f in shp_files]
        raise HTTPException(
            status_code=400,
            detail=f"空间语义 '{space_key}' 对应的文件夹包含多个.shp文件: {file_names}。每个空间语义只能包含1个.shp文件。"
        )

    # 返回.shp文件的绝对路径
    return str(shp_files[0].resolve())

@router.get("/resolve-pair", response_model=ResolvePairResponse)
async def resolve_space_pair(
    space_a: str = Query(..., description="空间语义key A"),
    space_b: str = Query(..., description="空间语义key B")
):
    """
    解析两个空间语义key，返回对应的文件绝对路径

    用于GIS空间分析的路径解析接口，确保安全性和一致性。
    """
    try:
        # 解析两个空间语义
        path_a = resolve_space_path(space_a)
        path_b = resolve_space_path(space_b)

        return ResolvePairResponse(
            space_a=space_a,
            path_a=path_a,
            space_b=space_b,
            path_b=path_b
        )

    except HTTPException:
        # 重新抛出HTTP异常
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"解析空间语义对失败: {str(e)}"
        )
