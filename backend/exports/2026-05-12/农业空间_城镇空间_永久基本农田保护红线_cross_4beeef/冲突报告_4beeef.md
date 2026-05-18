# 三区三线冲突检测分析报告

---

## 一、项目概况
- 检测日期：2026-05-12
- 数据来源：农业空间, 城镇空间, 永久基本农田保护红线
- 数据文件：ecological_space_test.shp, farmland_redline_test.shp, urban_space_test.shp
- 检测目的：冲突检测
- 坐标系统：EPSG:4326 (CGCS2000)

## 二、检测方法
- 技术路线：数据预处理 → 空间叠加相交分析(Intersection) → 冲突图斑生成 → 面积计算
- 分析工具：QGIS Python API + geopandas
- 面积计算：pyproj 测地面积计算

## 三、冲突检测结果

| 文件名 | 冲突斑块数 | 总面积(km²) | 总面积(ha) | 总面积(亩) |
|--------|-----------|------------|-----------|----------|

## 四、冲突分类
- cross_agricultural_space_farmland_redline_20260512_135720.shp：空间冲突
- cross_agricultural_space_urban_space_20260512_135215.shp：空间冲突
- cross_agricultural_space_urban_space_20260512_135721.shp：空间冲突
- cross_farmland_redline_urban_space_20260512_135722.shp：空间冲突
- pair_agricultural_space_urban_space_20260512_112754.shp：空间冲突
- pair_agricultural_space_urban_space_20260512_133907.shp：空间冲突
- pair_urban_space_agricultural_space_20260512_105600.shp：空间冲突

## 五、合规性审查结论
**综合结论：冲突**
- 总体冲突：3 个冲突斑块 — 总面积 1376.07 ha / 20641.04 亩

## 六、建议与处置方案
- 建议进一步核查冲突图斑的合规性