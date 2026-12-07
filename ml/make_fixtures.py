"""
Gera fixtures pequenas de MNIST para testar o modelo ONNX no npm test.

Seleciona 2 amostras por digito do conjunto de teste e grava os pixels 28x28 em
JSON. E apenas uma amostra de validacao (20 imagens), com atribuicao no README.
"""

import gzip
import json
import struct
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "ml" / "data"
OUT = ROOT / "tests" / "fixtures" / "mnist-digits.json"


def read_images(path: Path):
    with gzip.open(path, "rb") as f:
        magic, n, rows, cols = struct.unpack(">IIII", f.read(16))
        assert magic == 2051
        return np.frombuffer(f.read(n * rows * cols), dtype=np.uint8).reshape(n, rows, cols)


def read_labels(path: Path):
    with gzip.open(path, "rb") as f:
        magic, n = struct.unpack(">II", f.read(8))
        assert magic == 2049
        return np.frombuffer(f.read(n), dtype=np.uint8)


def main() -> int:
    images = read_images(DATA / "t10k-images-idx3-ubyte.gz")
    labels = read_labels(DATA / "t10k-labels-idx1-ubyte.gz")
    samples = []
    counts = {d: 0 for d in range(10)}
    for img, label in zip(images, labels):
        label = int(label)
        if counts[label] >= 2:
            continue
        counts[label] += 1
        samples.append({"label": label, "pixels": img.reshape(-1).astype(int).tolist()})
        if all(v >= 2 for v in counts.values()):
            break

    OUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "source": "MNIST t10k (CC BY-SA 3.0, Yann LeCun et al.)",
        "note": "2 amostras por digito; pixels uint8 28x28 em ordem de linha.",
        "samples": samples,
    }
    OUT.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"[fixtures] {len(samples)} amostras -> {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
