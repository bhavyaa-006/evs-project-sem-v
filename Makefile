.PHONY: install backend-install frontend-install dev test build

install: backend-install frontend-install

backend-install:
	uv venv backend/.venv
	uv pip install --python backend/.venv/bin/python -r backend/requirements.txt

frontend-install:
	cd frontend && npm install

dev:
	./dev.sh

test:
	backend/.venv/bin/pytest -q

build:
	cd frontend && npm run build
