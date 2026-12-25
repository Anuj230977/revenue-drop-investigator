import os
import tempfile

_tmp = tempfile.mkdtemp(prefix="rdi-")
os.environ["DATA_DIR"] = _tmp
os.environ["GEMINI_API_KEY"] = ""
os.environ.pop("GEMINI_ALLOW_LIVE", None)
