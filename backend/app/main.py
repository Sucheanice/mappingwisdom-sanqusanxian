import sentry_sdk
from fastapi import FastAPI
from fastapi.routing import APIRoute
from fastapi.openapi.docs import get_redoc_html, get_swagger_ui_html
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import HTMLResponse

from app.api.main import api_router
from app.core.config import settings


def custom_generate_unique_id(route: APIRoute) -> str:
    if route.tags:
        return f"{route.tags[0]}-{route.name}"
    return route.name


if settings.SENTRY_DSN and settings.ENVIRONMENT != "local":
    sentry_sdk.init(dsn=str(settings.SENTRY_DSN), enable_tracing=True)


app = FastAPI(
    title=settings.PROJECT_NAME,
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    docs_url=None,
    redoc_url=None,
    generate_unique_id_function=custom_generate_unique_id,
)


@app.get("/docs", include_in_schema=False)
async def custom_swagger_ui_html(req: Request) -> HTMLResponse:
    root_path = req.scope.get("root_path", "").rstrip("/")
    openapi_url = root_path + app.openapi_url
    html = get_swagger_ui_html(
        openapi_url=openapi_url,
        title=f"{app.title} - Swagger UI",
        swagger_js_url="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js",
        swagger_css_url="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css",
    )
    html_content = html.body.decode("utf-8") if isinstance(html.body, bytes) else str(html.body)

    custom_css_js = """
    <style>
        .swagger-ui .topbar { display: none !important; }
        .swagger-ui .topbar-wrapper { display: none !important; }
        .swagger-ui .topbar .download-url-wrapper { display: none !important; }
        .swagger-ui .info .title {
            font-size: 36px;
            font-weight: bold;
            color: #009639;
            margin: 20px 0;
        }
        .swagger-ui .info .title small {
            display: none;
        }
    </style>
    <script>
        window.addEventListener('load', function() {
            setTimeout(function() {
                const topbar = document.querySelector('.swagger-ui .topbar');
                if (topbar) {
                    topbar.style.display = 'none';
                }
                const topbarWrapper = document.querySelector('.swagger-ui .topbar-wrapper');
                if (topbarWrapper) {
                    topbarWrapper.style.display = 'none';
                }
                const title = document.querySelector('.swagger-ui .info .title');
                if (title) {
                    title.innerHTML = '<span style="font-size: 36px; font-weight: bold; color: #009639;">测智慧</span>';
                }
            }, 100);
        });
    </script>
    """
    html_content = html_content.replace("</head>", custom_css_js + "</head>")
    return HTMLResponse(content=html_content)


@app.get("/redoc", include_in_schema=False)
async def custom_redoc_html(req: Request) -> HTMLResponse:
    root_path = req.scope.get("root_path", "").rstrip("/")
    openapi_url = root_path + app.openapi_url
    return get_redoc_html(
        openapi_url=openapi_url,
        title=f"{app.title} - ReDoc",
        redoc_js_url="https://unpkg.com/redoc@2/bundles/redoc.standalone.js",
    )


if settings.all_cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.all_cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/health", tags=["health"])
async def health_check():
    return {"status": "ok"}
