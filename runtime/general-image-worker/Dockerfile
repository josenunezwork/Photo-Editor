FROM python:3.12.8-slim-bookworm@sha256:2199a62885a12290dc9c5be3ca0681d367576ab7bf037da120e564723292a2f0

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    NUMEXPR_NUM_THREADS=1 \
    NUMBA_NUM_THREADS=1 \
    NUMBA_CPU_NAME=generic \
    NUMBA_CACHE_DIR=/tmp/gimpshop-numba-cache

COPY requirements.lock /tmp/requirements.lock
RUN pip install --no-cache-dir --only-binary=:all: --require-hashes --requirement /tmp/requirements.lock
COPY bootstrap.py matting.py prewarm.py test_matting.py /opt/gimpshop/
RUN python /opt/gimpshop/prewarm.py && mv /tmp/gimpshop-numba-cache /opt/gimpshop/numba-cache-seed && chmod -R a+rX /opt/gimpshop
COPY compositing.py perspective.py appearance.py /opt/gimpshop/
USER 65534:65534
ENTRYPOINT ["python", "/opt/gimpshop/bootstrap.py"]
