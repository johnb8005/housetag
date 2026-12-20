# House Tag AR server. Build: docker build -t housetag .   Run: docker run -p 3000:3000 housetag
FROM oven/bun:1.4.5-alpine AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production \
  # the game uses the lite and full pose models; the heavy one is 27 MB of dead weight
  && rm -f node_modules/@mediapipe/pose/pose_landmark_heavy.tflite

FROM oven/bun:1.4.5-alpine
# openssl makes the self-signed certificate on first start (phones need https for the camera)
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=deps /app/node_modules node_modules
COPY package.json server.ts game.ts ./
COPY public public
RUN mkdir .cert && chown bun:bun .cert
USER bun
EXPOSE 3000
CMD ["bun", "server.ts"]
