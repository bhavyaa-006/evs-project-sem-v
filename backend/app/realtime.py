from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Any

from fastapi import WebSocket
from starlette.websockets import WebSocketDisconnect


@dataclass(eq=False)
class SocketConnection:
    websocket: WebSocket
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class DeviceWebSocketHub:
    def __init__(self) -> None:
        self._connections: dict[str, set[SocketConnection]] = {}
        self._lock = asyncio.Lock()

    async def connect(self, device_id: str, websocket: WebSocket) -> SocketConnection:
        await websocket.accept()
        connection = SocketConnection(websocket)
        async with self._lock:
            self._connections.setdefault(device_id, set()).add(connection)
        return connection

    async def disconnect(self, device_id: str, connection: SocketConnection) -> None:
        async with self._lock:
            connections = self._connections.get(device_id)
            if connections is None:
                return
            connections.discard(connection)
            if not connections:
                self._connections.pop(device_id, None)

    async def send(self, connection: SocketConnection, frame: dict[str, Any]) -> None:
        async with connection.send_lock:
            await connection.websocket.send_json(frame)

    async def broadcast(self, device_id: str, frame: dict[str, Any]) -> None:
        async with self._lock:
            connections = list(self._connections.get(device_id, ()))
        if not connections:
            return
        results = await asyncio.gather(
            *(self.send(connection, frame) for connection in connections),
            return_exceptions=True,
        )
        dead = [
            connection
            for connection, result in zip(connections, results)
            if isinstance(result, (WebSocketDisconnect, RuntimeError, OSError))
        ]
        for connection in dead:
            await self.disconnect(device_id, connection)


hub = DeviceWebSocketHub()
