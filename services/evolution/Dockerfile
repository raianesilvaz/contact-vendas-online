FROM evoapicloud/evolution-api:v2.3.8@sha256:b2712c06caf333c7a7ade3bbbdd25f70c32abb74537ec75f786c24c99675deb3 AS original
FROM original AS builder
USER root
RUN apk add --no-cache git python3
WORKDIR /src
RUN git init . && git remote add origin https://github.com/EvolutionAPI/evolution-api.git && git fetch --depth 1 origin 182c255ae351ff31043d7d6b872799b809338c42 && git checkout FETCH_HEAD
COPY --from=original /evolution/node_modules /src/node_modules
COPY contact-history.cjs patch-source.py contact-inbound-diagnostics.cjs contact-guardian-collector.cjs contact-guardian-recovery.cjs patch-inbound-diagnostics.py contact-unavailable-resend.cjs patch-unavailable-resend.py contact-lid-phone.cjs patch-lid-phone.py /patch/
RUN python3 /patch/patch-source.py && python3 /patch/patch-inbound-diagnostics.py && python3 /patch/patch-unavailable-resend.py && python3 /patch/patch-lid-phone.py && npm run build
FROM original
COPY --from=builder /src/dist /evolution/dist
COPY --from=builder /src/node_modules/baileys/lib/Utils/history.js /evolution/node_modules/baileys/lib/Utils/history.js
EXPOSE 8080
