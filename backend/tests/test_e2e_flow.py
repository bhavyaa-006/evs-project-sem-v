from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import create_app
from app.models import DeviceState as ORMDeviceState
from app.schemas import DeviceState as SchemaDeviceState, TelemetryPacket


def telemetry(state: str, *, flow: float, valve_open: bool, second: int) -> dict:
    return {
        "device_id": "tap-node-01",
        "recorded_at": f"2026-12-01T10:00:{second:02d}Z",
        "state": state,
        "pulses_per_sec": flow * 2,
        "frequency_hz": flow * 2,
        "flow_rate_lpm": flow,
        "session_litres": 0.25 if state == "FLOWING" else 0,
        "lifetime_litres": 120.5 + second,
        "continuous_flow_sec": second if state == "FLOWING" else 0,
        "valve_open": valve_open,
        "fault_limit_sec": 300,
        "min_flow_threshold": 0.1,
    }


def next_frame(websocket, event_type: str) -> dict:
    for _ in range(20):
        frame = websocket.receive_json()
        if frame.get("type") == event_type:
            return frame
    raise AssertionError(f"WebSocket did not emit {event_type} in the expected frames.")


def test_full_device_lifecycle_and_websocket_contract(tmp_path) -> None:
    expected_states = {"IDLE", "FLOWING", "FAULT_LOCKED"}
    assert {state.value for state in ORMDeviceState} == expected_states
    assert {state.value for state in SchemaDeviceState} == expected_states
    assert set(TelemetryPacket.model_fields) == {
        "device_id",
        "recorded_at",
        "state",
        "pulses_per_sec",
        "frequency_hz",
        "flow_rate_lpm",
        "session_litres",
        "lifetime_litres",
        "continuous_flow_sec",
        "valve_open",
        "fault_limit_sec",
        "min_flow_threshold",
    }

    database = tmp_path / "integration.sqlite"
    app = create_app(f"sqlite:///{database}")

    with TestClient(app) as client:
        origins = client.options(
            "/api/v1/devices",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        assert origins.status_code == 200
        assert origins.headers["access-control-allow-origin"] == "http://localhost:5173"

        device_response = client.get("/api/v1/devices/tap-node-01")
        assert device_response.status_code == 200
        assert device_response.json()["state"] == "IDLE"
        assert device_response.json()["location_name"] == "Public Drinking Water Tap - Node 01"

        with client.websocket_connect("/ws/devices/tap-node-01") as websocket:
            first = websocket.receive_json()
            second = websocket.receive_json()
            assert {first["type"], second["type"]} == {"STATE_CHANGE", "CONFIG_UPDATED"}
            assert first["data"]["device_id"] == "tap-node-01"

            idle_response = client.post(
                "/api/v1/devices/tap-node-01/telemetry",
                json=telemetry("IDLE", flow=0, valve_open=True, second=1),
            )
            assert idle_response.status_code == 201
            assert idle_response.json()["recorded_at"].endswith("Z")
            idle_frame = next_frame(websocket, "TELEMETRY")
            assert idle_frame["data"]["state"] == "IDLE"

            flow_response = client.post(
                "/api/v1/devices/tap-node-01/telemetry",
                json=telemetry("FLOWING", flow=1.2, valve_open=True, second=2),
            )
            assert flow_response.status_code == 201
            flow_state = next_frame(websocket, "STATE_CHANGE")
            flow_packet = next_frame(websocket, "TELEMETRY")
            assert flow_state["data"]["state"] == "FLOWING"
            assert flow_packet["data"]["flow_rate_lpm"] == 1.2

            fault_response = client.post(
                "/api/v1/devices/tap-node-01/events/fault",
                json={
                    "triggered_at": "2026-12-01T10:00:03Z",
                    "duration_sec": 300,
                    "water_dispensed_l": 0.4,
                    "water_saved_l": 18.6,
                },
            )
            assert fault_response.status_code == 201
            fault_frame = next_frame(websocket, "STATE_CHANGE")
            assert fault_frame["data"]["state"] == "FAULT_LOCKED"
            assert fault_frame["data"]["valve_open"] is False
            assert fault_frame["data"]["fault_event"]["water_saved_l"] == 18.6

            queued_response = client.post("/api/v1/devices/tap-node-01/reset")
            assert queued_response.status_code == 200
            queued = queued_response.json()
            assert queued["status"] == "QUEUED"
            assert queued["command_type"] == "RESET_FAULT"

            polling_response = client.get("/api/v1/devices/tap-node-01/telemetry")
            assert polling_response.status_code == 200
            polled = polling_response.json()["commands"]
            assert polled == [{"command_id": queued["command_id"], "command_type": "RESET_FAULT"}]

            ack_response = client.post(
                f"/api/v1/devices/tap-node-01/commands/{queued['command_id']}/ack",
                json={"command_type": "RESET_FAULT"},
            )
            assert ack_response.status_code == 200
            ack_frame = next_frame(websocket, "COMMAND_ACK")
            assert ack_frame["data"]["command_id"] == queued["command_id"]
            assert ack_frame["data"]["status"] == "ACKED"
            assert ack_frame["data"]["acked_at"].endswith("Z")

            websocket.send_json({"type": "PING"})
            assert websocket.receive_json() == {"type": "PONG"}

            reset_response = client.post(
                "/api/v1/devices/tap-node-01/events/reset",
                json={"resolved_by": "ESP32", "recorded_at": "2026-12-01T10:00:04Z"},
            )
            assert reset_response.status_code == 200
            reset_frame = next_frame(websocket, "STATE_CHANGE")
            assert reset_frame["data"]["state"] == "IDLE"
            assert reset_frame["data"]["valve_open"] is True

            config_response = client.patch(
                "/api/v1/devices/tap-node-01/config",
                json={"fault_limit_sec": 10, "min_flow_threshold": 0.2, "calibration_factor": 1.05},
            )
            assert config_response.status_code == 200
            config_frame = next_frame(websocket, "CONFIG_UPDATED")
            assert config_frame["data"]["fault_limit_sec"] == 10
            assert config_frame["data"]["calibration_factor"] == 1.05

            force_close = client.post("/api/v1/devices/tap-node-01/force-close")
            assert force_close.status_code == 200
            force_command = force_close.json()
            assert force_command["command_type"] == "FORCE_CLOSE"
            force_poll = client.get("/api/v1/devices/tap-node-01/telemetry").json()
            assert force_poll["commands"][0]["command_type"] == "FORCE_CLOSE"

        summary = client.get("/api/v1/analytics/tap-node-01/summary")
        assert summary.status_code == 200
        assert summary.json()["estimated_water_saved_l"] == 18.6
        history = client.get("/api/v1/analytics/tap-node-01/telemetry?limit=60")
        assert history.status_code == 200
        assert [row["state"] for row in history.json()] == ["IDLE", "FLOWING"]
        faults = client.get("/api/v1/analytics/tap-node-01/faults")
        assert faults.status_code == 200
        assert faults.json()[0]["resolved_by"] == "ESP32"
        cycles = client.get("/api/v1/analytics/tap-node-01/cycles")
        assert cycles.status_code == 200
        assert cycles.json()[0]["is_fault"] is True

        with client.websocket_connect("/ws/devices/tap-node-01") as hydrated:
            hydrated_frames = [hydrated.receive_json() for _ in range(3)]
            assert [frame["type"] for frame in hydrated_frames] == [
                "TELEMETRY",
                "STATE_CHANGE",
                "CONFIG_UPDATED",
            ]
            assert hydrated_frames[0]["data"]["flow_rate_lpm"] == 1.2
            assert hydrated_frames[1]["data"]["state"] == "IDLE"
