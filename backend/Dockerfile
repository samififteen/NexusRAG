FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/home/nexusrag/.cache/huggingface

WORKDIR /app

# curl is used by the container health check; libgomp1 is required by the ML runtime.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl libgomp1 build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --upgrade pip && pip install -r requirements.txt

COPY . .

RUN mkdir -p /app/data/uploads /app/data/chroma /home/nexusrag/.cache/huggingface \
    && useradd --create-home --uid 10001 nexusrag \
    && chown -R nexusrag:nexusrag /app /home/nexusrag

USER nexusrag

EXPOSE 8000

# Apply database migrations, then start the API server.
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
