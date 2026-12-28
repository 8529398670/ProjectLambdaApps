FROM python:3.14-alpine3.24
WORKDIR /lambda
# Some pages have their address of the video worked out by a script.
RUN apk add --no-cache ffmpeg nodejs
COPY . .
RUN pip install --no-cache-dir -r requirements.txt
