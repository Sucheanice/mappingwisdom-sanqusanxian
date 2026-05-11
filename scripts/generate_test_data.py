"""
生成三区三线测试 SHP 数据
中心区域：中国四川省 (104.0E, 30.0N)
生成 6 个分类的 GeoJSON 并转换为 SHP
"""

import json
import os
import sys
from pathlib import Path

import fiona
from fiona.crs import from_epsg
from shapely.geometry import mapping, Polygon, Point, LineString, box
from shapely import affinity

TESTDATA_DIR = Path(__file__).parent.parent / "backend" / "testdata"

CATEGORIES = {
    "urban_space": {
        "label": "城镇空间",
        "color": "#52c41a",
        "description": "城市化拓展区",
    },
    "agricultural_space": {
        "label": "农业空间",
        "color": "#faad14",
        "description": "农业生产优化区",
    },
    "ecological_space": {
        "label": "生态空间",
        "color": "#ff4d4f",
        "description": "生态保护控制区",
    },
    "urban_boundary": {
        "label": "城镇开发边界",
        "color": "#722ed1",
        "description": "城镇发展控制线",
    },
    "farmland_redline": {
        "label": "永久基本农田保护红线",
        "color": "#1890ff",
        "description": "农业生产控制线",
    },
    "ecological_redline": {
        "label": "生态保护红线",
        "color": "#13c2c2",
        "description": "生态保护控制线",
    },
}

CENTER_LON = 104.0
CENTER_LAT = 30.0

def make_polygon(center_x, center_y, w, h, rotation=0):
    """Create a rectangle polygon at center with given width/height in degrees"""
    poly = box(center_x - w/2, center_y - h/2, center_x + w/2, center_y + h/2)
    if rotation:
        poly = affinity.rotate(poly, rotation, origin='centroid')
    return poly

def make_circle(center_x, center_y, radius, segments=32):
    """Approximate a circle polygon"""
    return Point(center_x, center_y).buffer(radius, resolution=segments)

def make_line(x1, y1, x2, y2):
    """Create a LineString"""
    return LineString([(x1, y1), (x2, y2)])

def generate_features():
    """Generate test polygons for each category"""
    features = {}

    # 城镇空间 - 3个城市区域 (polygon)
    features["urban_space"] = [
        make_polygon(104.05, 30.65, 0.15, 0.10, rotation=5),  # 城区A
        make_polygon(103.95, 30.55, 0.08, 0.07, rotation=-10),  # 城区B
        make_polygon(104.12, 30.58, 0.06, 0.05),  # 城区C
    ]

    # 农业空间 - 4个农田区域 (polygon), 部分与城镇接壤
    features["agricultural_space"] = [
        make_polygon(103.85, 30.65, 0.18, 0.12, rotation=8),   # 农田1
        make_polygon(104.20, 30.55, 0.12, 0.09, rotation=-5),  # 农田2
        make_polygon(103.90, 30.48, 0.10, 0.08),                # 农田3
        make_polygon(104.10, 30.70, 0.07, 0.06),                # 农田4
    ]

    # 生态空间 - 3个自然生态区域 (polygon)
    features["ecological_space"] = [
        make_circle(103.80, 30.72, 0.08),    # 生态林区A
        make_circle(104.22, 30.50, 0.06),    # 生态湿地B
        make_polygon(103.85, 30.40, 0.14, 0.08, rotation=15),  # 生态草原C
    ]

    # 城镇开发边界 - 2条边界线 (linestring), 包围城镇空间
    features["urban_boundary"] = [
        make_line(103.90, 30.72, 103.90, 30.62),  # 北边界
        make_polygon(104.05, 30.65, 0.20, 0.14, rotation=5).boundary,  # 环形边界
    ]

    # 永久基本农田保护红线 - 2个重点保护区 (polygon), 应在农业空间内部
    features["farmland_redline"] = [
        make_polygon(103.88, 30.63, 0.10, 0.06, rotation=8),   # 基本农田A
        make_polygon(104.18, 30.56, 0.08, 0.05, rotation=-5),  # 基本农田B
    ]

    # 生态保护红线 - 2个重点保护区 (polygon), 应在生态空间内部
    features["ecological_redline"] = [
        make_circle(103.80, 30.72, 0.05),    # 生态红线A
        make_polygon(103.88, 30.42, 0.08, 0.05, rotation=15),  # 生态红线B
    ]

    return features

def geojson_to_shp(geometries, output_dir, filename, crs_wkt=None):
    """Convert a list of shapely geometries to SHP format"""
    schema = {
        'geometry': 'Unknown',
        'properties': {'id': 'int', 'name': 'str', 'area_ha': 'float'},
    }

    geom_type = geometries[0].geom_type
    if geom_type == 'Polygon':
        schema['geometry'] = 'Polygon'
    elif geom_type == 'LineString':
        schema['geometry'] = 'LineString'
    elif geom_type == 'Point':
        schema['geometry'] = 'Point'

    shp_path = output_dir / f"{filename}.shp"
    shx_path = output_dir / f"{filename}.shx"
    dbf_path = output_dir / f"{filename}.dbf"
    prj_path = output_dir / f"{filename}.prj"

    with fiona.open(
        str(shp_path), 'w',
        driver='ESRI Shapefile',
        schema=schema,
        crs=from_epsg(4326),
    ) as c:
        for i, geom in enumerate(geometries):
            c.write({
                'geometry': mapping(geom),
                'properties': {
                    'id': i + 1,
                    'name': f'Feature_{i+1}',
                    'area_ha': round(geom.area * 110574 * 43920, 2) if geom.geom_type == 'Polygon' else 0,
                },
            })

    print(f"  Created {filename}.shp ({len(geometries)} features)")
    return shp_path, shx_path, dbf_path, prj_path

def main():
    features = generate_features()

    print("Generating test SHP data for 三区三线...")
    print(f"Target directory: {TESTDATA_DIR}")
    print()

    # Ensure clean directory
    TESTDATA_DIR.mkdir(parents=True, exist_ok=True)
    for f in TESTDATA_DIR.glob("*.*"):
        f.unlink()

    # Generate SHP files for each category
    for cat_key, cat_info in CATEGORIES.items():
        cat_dir = TESTDATA_DIR / cat_key
        cat_dir.mkdir(parents=True, exist_ok=True)
        for f in cat_dir.glob("*.*"):
            f.unlink()

        geoms = features[cat_key]
        print(f"[{cat_info['label']}] {cat_key}:")
        geojson_to_shp(geoms, cat_dir, f"{cat_key}_test")

    print()
    print(f"Done! Generated SHP files in {TESTDATA_DIR}")
    print()
    print("Category directories:")
    for d in sorted(TESTDATA_DIR.iterdir()):
        if d.is_dir():
            files = list(d.glob("*"))
            print(f"  {d.name}/: {len(files)} files")

if __name__ == "__main__":
    main()
