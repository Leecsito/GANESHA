import os

# Las pruebas no deben cargar el modelo de audio en segundo plano.
os.environ["GANESHA_PRELOAD_AUDIO"] = "0"
