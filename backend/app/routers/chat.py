from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user
from backend.app.routers.common import page_params
from backend.app.services import chat as chat_service

router = APIRouter(prefix="/chat", tags=["chat"])


@router.get("/conversations")
async def conversations(tg: TgUser = Depends(get_current_user)):
    return {"items": await chat_service.list_conversations(tg.id)}


class OpenConvBody(BaseModel):
    peer_id: int


@router.post("/conversations")
async def open_conversation(body: OpenConvBody, tg: TgUser = Depends(get_current_user)):
    return await chat_service.get_or_create_conversation(tg.id, body.peer_id)


@router.get("/conversations/{conv_id}/messages")
async def get_messages(
    conv_id: str,
    after: str | None = Query(None),
    limit: int = Query(100, le=200),
    tg: TgUser = Depends(get_current_user),
):
    items = await chat_service.list_messages(tg.id, conv_id, after, limit)
    await chat_service.mark_read(tg, conv_id)
    return {"items": items}


class SendMessageBody(BaseModel):
    text: str | None = None
    card_character_id: int | None = None
    trade_id: int | None = None


@router.post("/conversations/{conv_id}/messages")
async def send_message(conv_id: str, body: SendMessageBody,
                       tg: TgUser = Depends(get_current_user)):
    return await chat_service.send_message(
        tg, conv_id, body.text, body.card_character_id, body.trade_id
    )


@router.post("/conversations/{conv_id}/read")
async def mark_read(conv_id: str, tg: TgUser = Depends(get_current_user)):
    await chat_service.mark_read(tg, conv_id)
    return {"ok": True}
