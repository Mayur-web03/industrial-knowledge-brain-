"""CPU-only quantized all-MiniLM-L6-v2 for the PostgreSQL index."""
import hashlib
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
BASE = f"https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/{REVISION}"
TOKENIZER = ("tokenizer.json", "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037")
WEIGHTS = ("onnx/model_quint8_avx2.onnx", "b941bf19f1f1283680f449fa6a7336bb5600bdcd5f84d10ddc5cd72218a0fd21")


def artifact(name, expected):
    root = Path.home() / ".cache" / "industrial-nexus" / REVISION
    root.mkdir(parents=True, exist_ok=True)
    path = root / Path(name).name
    if path.is_file():
        with path.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() == expected:
                return str(path)
    digest = hashlib.sha256()
    tmp = NamedTemporaryFile(dir=root, delete=False)
    try:
        with tmp, urlopen(f"{BASE}/{name}", timeout=25) as response:
            while block := response.read(256 * 1024):
                tmp.write(block)
                digest.update(block)
        if digest.hexdigest() != expected:
            raise ValueError("Unexpected MiniLM artifact checksum")
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
    return str(path)


class MiniLM:
    def __init__(self):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.tokenizer = Tokenizer.from_file(artifact(*TOKENIZER))
        self.tokenizer.no_padding()
        self.tokenizer.enable_truncation(max_length=256)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        self.session = ort.InferenceSession(artifact(*WEIGHTS), options,
                                            providers=["CPUExecutionProvider"])

    def __call__(self, strings):
        import numpy as np

        # Unpadded single sequences avoid allocating a full batch at max length.
        for value in strings:
            tokens = self.tokenizer.encode(value)
            inputs = {"input_ids": np.asarray([tokens.ids], dtype=np.int64),
                      "attention_mask": np.asarray([tokens.attention_mask], dtype=np.int64),
                      "token_type_ids": np.asarray([tokens.type_ids], dtype=np.int64)}
            output = self.session.run(None, inputs)[0]
            vector = output[0].mean(axis=0)
            yield vector / max(np.linalg.norm(vector), 1e-12)


if __name__ == "__main__":
    for item in (TOKENIZER, WEIGHTS):
        artifact(*item)
