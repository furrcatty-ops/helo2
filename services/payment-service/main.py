from fastapi import FastAPI, HTTPException, Response
import os, time, requests, random
from prometheus_client import Counter, Histogram, generate_latest, CONTENT_TYPE_LATEST

app = FastAPI()
SERVICE = os.getenv('SERVICE_NAME', 'payment-service')
DOWNSTREAM = os.getenv('DOWNSTREAM', '')

REQUEST_COUNT = Counter('request_count', 'Total request count', ['service'])
REQUEST_LATENCY = Histogram('request_latency_seconds', 'Request latency', ['service'])
ERROR_COUNT = Counter('error_count', 'Error count', ['service'])

CHAOS = {
    'delay_ms': 0,
    'error_rate': 0.0,
    'cpu_burn_ms': 0,
    'memory_leak_kb': 0,
}
LEAK_BUCKET = []


def _burn_cpu(ms: int):
    if ms <= 0:
        return
    end = time.perf_counter() + (ms / 1000.0)
    v = 0.0
    while time.perf_counter() < end:
        v += random.random() * random.random()
    return v


def _apply_chaos():
    if CHAOS['delay_ms'] > 0:
        time.sleep(CHAOS['delay_ms'] / 1000.0)
    _burn_cpu(int(CHAOS['cpu_burn_ms']))
    if CHAOS['memory_leak_kb'] > 0:
        LEAK_BUCKET.append(bytearray(int(CHAOS['memory_leak_kb']) * 1024))
    if random.random() < float(CHAOS['error_rate']):
        ERROR_COUNT.labels(SERVICE).inc()
        raise HTTPException(status_code=500, detail='Injected failure')

@app.get('/health')
def health():
    return {'service': SERVICE, 'status': 'ok'}

@app.get('/metrics')
def metrics():
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

@app.post('/process')
def process():
    with REQUEST_LATENCY.labels(SERVICE).time():
        REQUEST_COUNT.labels(SERVICE).inc()
        _apply_chaos()
        # simulate payment processing
        time.sleep(random.uniform(0.05, 0.2))
        # write to database and notify
        if DOWNSTREAM:
            for url in DOWNSTREAM.split(','):
                try:
                    requests.post(url + '/process', timeout=3)
                except Exception:
                    ERROR_COUNT.labels(SERVICE).inc()
        return {'service': SERVICE, 'payment': 'processed'}


@app.get('/chaos/config')
def get_chaos_config():
    return {'service': SERVICE, 'chaos': CHAOS, 'leak_chunks': len(LEAK_BUCKET)}


@app.post('/chaos/config')
def set_chaos_config(config: dict):
    for key in CHAOS:
        if key in config:
            CHAOS[key] = config[key]
    if config.get('reset_memory', False):
        LEAK_BUCKET.clear()
    return {'service': SERVICE, 'chaos': CHAOS, 'leak_chunks': len(LEAK_BUCKET)}

@app.get('/')
def root():
    return {'service': SERVICE}
