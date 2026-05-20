from fastapi import APIRouter

from app.api.routes import ai, map_ws, shp, qgis, qgisai

api_router = APIRouter()

api_router.include_router(map_ws.router)
api_router.include_router(shp.router, prefix="/shp", tags=["shp"])
api_router.include_router(qgis.router, prefix="/qgis", tags=["qgis"])
api_router.include_router(qgisai.router, prefix="/qgisai", tags=["qgisai"])
api_router.include_router(ai.router, prefix="/ai", tags=["ai"])
