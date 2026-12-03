import os

# Las pruebas no deben cargar el modelo de audio en segundo plano ni
# ejecutar la limpieza de adjuntos.
os.environ["GANESHA_PRELOAD_AUDIO"] = "0"
os.environ["GANESHA_CLEANUP_ADJUNTOS"] = "0"
