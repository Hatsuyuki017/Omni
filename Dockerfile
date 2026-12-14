# Only for the dedicated Omni QA branch. No credentials are required to build.
FROM node:24-bookworm AS build
RUN if ! command -v python3 || ! command -v git; then apt-get update && apt-get install -y --no-install-recommends git python3; fi
WORKDIR /src
COPY cloud-test/runtime.py cloud-test/runtime.json cloud-test/
RUN python3 -B cloud-test/runtime.py /runtime
COPY omni_db.py omni_metadata.py omni_research.py ./
COPY public/icon.svg public/experiments.js public/experiments.css public/
COPY public/apps/quiz/js/palettes.js public/apps/quiz/js/
COPY public/research/ public/research/
COPY public/vendor/pdfjs/ public/vendor/pdfjs/
COPY cloud/ cloud/
COPY cloud-test/ cloud-test/
COPY public/apps/calendar/ public/apps/calendar/
COPY public/blog.js public/blog.css public/homepage.js public/homepage-url.js public/embed.css public/
COPY environments/*.json environments/
COPY tools/check_environments.py tools/
RUN python3 -B tools/check_environments.py && python3 -B cloud-test/build.py /bundle --runtime /runtime \
    && python3 -B -m unittest discover -s cloud-test -p "test_research_backend.py" \
    && node --test cloud-test/gate.test.mjs && node cloud-test/check.mjs /bundle

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /bundle/ ./
RUN mkdir -p /var/omni-test && chown node:node /var/omni-test
USER node
EXPOSE 10000
CMD ["node", "server/omni-test.mjs"]
