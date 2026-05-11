from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
import httpx

from app.core.config import settings

router = APIRouter()


class ChatRequest(BaseModel):
    message: str
    context: str = ""


class ChatResponse(BaseModel):
    reply: str


@router.post("/chat", response_model=ChatResponse)
async def chat(request: ChatRequest):
    try:
        messages = [
            {"role": "system", "content": "你是一个国土空间规划分析助手。用简洁专业的中文回答用户问题。不要过度解释，直接给出结论。"}
        ]
        if request.context:
            messages.append({"role": "user", "content": f"当前分析数据：\n{request.context}"})
        messages.append({"role": "user", "content": request.message})

        payload = {
            "model": settings.LM_STUDIO_MODEL,
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": -1,
        }

        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                f"{settings.LM_STUDIO_BASE_URL}/chat/completions",
                json=payload,
            )
            resp.raise_for_status()
            data = resp.json()
            reply = data["choices"][0]["message"]["content"] or ""
            return ChatResponse(reply=reply)

    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"AI 服务请求失败: {str(e)}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI 对话失败: {str(e)}")
