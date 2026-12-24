FROM python:3.14-alpine3.24
WORKDIR /lambda
RUN apk add --no-cache ffmpeg
COPY . .
RUN pip install --no-cache-dir -r requirements.txt
