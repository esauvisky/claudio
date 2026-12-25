FROM node:22-bookworm-slim AS build
RUN npm install -g pnpm@12.28.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/protocol/package.json packages/protocol/
COPY packages/daemon/package.json packages/daemon/
COPY packages/web/package.json packages/web/
RUN pnpm install --frozen-lockfile
COPY packages packages
RUN pnpm build
RUN rm -rf node_modules packages/*/node_modules \
  && pnpm install --frozen-lockfile --prod --filter '@claudio/daemon...'

FROM node:22-bookworm-slim
# Claude's Bash tool and the user's hooks run in this image, so it carries the command line tools they expect.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git jq less openssh-client procps python3 ripgrep \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
# The Agent SDK's platform package holds the complete Claude Code binary.
RUN chmod +x /app/packages/daemon/dist/cli.js \
  && ln -s /app/packages/daemon/dist/cli.js /usr/local/bin/claudio \
  && ln -s /app/node_modules/.pnpm/@anthropic-ai+claude-agent-sdk-linux-*/node_modules/@anthropic-ai/claude-agent-sdk-linux-*/claude /usr/local/bin/claude
ENV SHELL=/bin/bash LANG=C.UTF-8 DISABLE_UPDATES=1 DISABLE_INSTALLATION_CHECKS=1
CMD ["claudio", "daemon"]
