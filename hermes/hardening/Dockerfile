# A hardened image for a hosted Hermes Agent gateway.
# Build from the hermes folder: docker build -f hardening/Dockerfile -t hermes-hardened .
#   - Hermes is installed from one pinned commit, in a checkout and a virtualenv that root owns and nobody else can write.
#   - The process runs as an unprivileged user with no login shell.
#   - No secret is in any layer: the Slack tokens arrive at run time from an env file mounted read only.
#   - The entrypoint refuses to start as root, or when the env file is not mode 600 and owned by that user.
FROM python:3.15-slim

ARG HERMES_COMMIT=c419cf7c864ac0ee511dbd9f7091a8bba0b567ee
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_DISABLE_PIP_VERSION_CHECK=1

# Python 3.14 is the version Hermes pins its YAML library for (ruamel.yaml is only listed for 3.14 and later).
# Hermes refuses a wheel build ("distributed via the shell installer, Docker image or Nix") and plain pip cannot
# resolve its pins (they rely on uv overrides), so the checkout of one pinned commit is installed with uv from
# Hermes' own lock file, into /opt/hermes-venv.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git tini \
 && rm -rf /var/lib/apt/lists/* \
 && git clone --filter=blob:none https://github.com/NousResearch/hermes-agent /opt/hermes \
 && git -C /opt/hermes checkout --quiet ${HERMES_COMMIT} \
 && pip install --no-cache-dir uv \
 && cd /opt/hermes && UV_PROJECT_ENVIRONMENT=/opt/hermes-venv uv sync --frozen --no-dev --extra slack \
 && pip uninstall -y uv \
 && apt-get purge -y git && apt-get autoremove -y

RUN useradd --uid 10001 --user-group --create-home --home-dir /home/hermes --shell /usr/sbin/nologin hermes \
 && mkdir -p /data && chown hermes:hermes /data

COPY hardening/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY launch_with_standins.py /opt/launch_with_standins.py
RUN chmod 0755 /usr/local/bin/entrypoint.sh

USER hermes
ENV HERMES_HOME=/data PATH=/opt/hermes-venv/bin:$PATH
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["hermes", "gateway", "run"]
