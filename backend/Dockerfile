FROM python:3.14

WORKDIR /app

# Copy application sources
COPY . /app

# Copy requirements first to leverage Docker layer caching
COPY requirements.txt /app/requirements.txt

RUN pip install --upgrade -r /app/requirements.txt

# Use the start script from the repository and ensure it's executable.
# The repository contains `start.sh` which reads Docker secrets or env vars
# and constructs DATABASE_URL before launching the app.
COPY start.sh /app/start.sh
RUN chmod +x /app/start.sh

EXPOSE 8080

CMD ["/app/start.sh"]
