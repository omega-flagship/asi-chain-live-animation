FROM docker:28-cli AS docker_cli

FROM python:3.12-slim
WORKDIR /opt/observatory
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

RUN pip install --no-cache-dir 'aiohttp>=3.10,<4' \
    'omega-chain-tools @ https://codeload.github.com/omega-flagship/chain-tools/tar.gz/cd3c22c63a0fe2df0b42ff7d457144156db98001'
COPY --from=docker_cli /usr/local/bin/docker /usr/local/bin/docker
COPY serve.py .
COPY app/ app/
COPY docker/shard_logs.py docker/shard_logs.py

USER 65534:65534
ENTRYPOINT ["python", "serve.py"]
CMD ["--port", "18765"]
