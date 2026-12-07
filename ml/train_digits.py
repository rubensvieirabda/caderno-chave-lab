"""
Treino local do classificador de digitos (MNIST -> ONNX) usado pelo Caderno Chave Lab.

Este script NAO roda no build nem no deploy. Ele e executado manualmente, com
seed fixa, e o artefato resultante (public/models/mnist-digits.onnx) e versionado
junto com o SHA-256. O site apenas executa a inferencia local no navegador.

Arquitetura: MLP 784 -> 128 (ReLU) -> 10 (softmax), entrada [0,1] com tinta=1.
Augmentacao (rotacao, escala, translacao, espessura) aproxima o modelo das fotos
reais de caderno, que sao bem mais ruidosas que o MNIST original.

Uso:
    python ml/train_digits.py --epochs 14 --seed 20261207
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import struct
import sys
import time
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "ml" / "data"
MODELS = ROOT / "public" / "models"
MODEL_PATH = MODELS / "mnist-digits.onnx"
META_PATH = MODELS / "mnist-digits.meta.json"
SHA_PATH = ROOT / "models" / "mnist-digits.onnx.sha256"


def read_idx_images(path: Path) -> np.ndarray:
    with gzip.open(path, "rb") as f:
        magic, n, rows, cols = struct.unpack(">IIII", f.read(16))
        if magic != 2051:
            raise ValueError(f"magic inesperado em {path}: {magic}")
        buf = f.read(n * rows * cols)
    return np.frombuffer(buf, dtype=np.uint8).reshape(n, rows, cols)


def read_idx_labels(path: Path) -> np.ndarray:
    with gzip.open(path, "rb") as f:
        magic, n = struct.unpack(">II", f.read(8))
        if magic != 2049:
            raise ValueError(f"magic inesperado em {path}: {magic}")
        buf = f.read(n)
    return np.frombuffer(buf, dtype=np.uint8)


def load_split(prefix: str) -> tuple[np.ndarray, np.ndarray]:
    images = read_idx_images(DATA / f"{prefix}-images-idx3-ubyte.gz")
    labels = read_idx_labels(DATA / f"{prefix}-labels-idx1-ubyte.gz")
    x = images.reshape(images.shape[0], -1).astype(np.float32) / 255.0
    return x, labels.astype(np.int64)


def augment_batch(x: np.ndarray, rng: np.random.Generator, amount: float = 0.6) -> np.ndarray:
    """Aplica transformacoes geometricas leves mantendo tinta=1 em fundo 0."""
    n = x.shape[0]
    out = x.reshape(n, 28, 28).copy()
    chosen = rng.random(n) < amount
    idxs = np.nonzero(chosen)[0]
    for i in idxs:
        img = out[i]
        angle = rng.uniform(-14.0, 14.0)
        scale = rng.uniform(0.82, 1.18)
        tx = rng.uniform(-2.2, 2.2)
        ty = rng.uniform(-2.2, 2.2)
        mat = cv2.getRotationMatrix2D((13.5, 13.5), angle, scale)
        mat[0, 2] += tx
        mat[1, 2] += ty
        warped = cv2.warpAffine(
            img,
            mat,
            (28, 28),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=0.0,
        )
        roll = rng.random()
        if roll < 0.12:
            warped = cv2.dilate(warped, np.ones((2, 2), np.uint8))
        elif roll > 0.94:
            warped = cv2.erode(warped, np.ones((2, 2), np.uint8))
        out[i] = np.clip(warped, 0.0, 1.0)
    return out.reshape(n, -1)


def init_params(rng: np.random.Generator) -> dict[str, np.ndarray]:
    # He init para ReLU e Xavier para a saida.
    w1 = rng.normal(0.0, np.sqrt(2.0 / 784), (784, 128)).astype(np.float32)
    b1 = np.zeros(128, dtype=np.float32)
    w2 = rng.normal(0.0, np.sqrt(2.0 / 128), (128, 10)).astype(np.float32)
    b2 = np.zeros(10, dtype=np.float32)
    return {"w1": w1, "b1": b1, "w2": w2, "b2": b2}


def forward(params: dict[str, np.ndarray], xb: np.ndarray):
    z1 = xb @ params["w1"] + params["b1"]
    a1 = np.maximum(z1, 0.0)
    logits = a1 @ params["w2"] + params["b2"]
    logits -= logits.max(axis=1, keepdims=True)
    exp = np.exp(logits)
    probs = exp / exp.sum(axis=1, keepdims=True)
    return z1, a1, probs


def accuracy(params: dict[str, np.ndarray], x: np.ndarray, y: np.ndarray, batch: int = 512) -> float:
    correct = 0
    for start in range(0, x.shape[0], batch):
        xb = x[start:start + batch]
        yb = y[start:start + batch]
        _, _, probs = forward(params, xb)
        correct += int((probs.argmax(axis=1) == yb).sum())
    return correct / x.shape[0]


def train(args: argparse.Namespace) -> dict:
    rng = np.random.default_rng(args.seed)
    print("[ml] carregando MNIST...")
    x_train, y_train = load_split("train")
    x_test, y_test = load_split("t10k")
    print(f"[ml] treino={x_train.shape[0]} teste={x_test.shape[0]}")

    params = init_params(rng)
    moments = {k: np.zeros_like(v) for k, v in params.items()}
    velocities = {k: np.zeros_like(v) for k, v in params.items()}
    beta1, beta2, eps = 0.9, 0.999, 1e-8
    lr0 = args.lr
    step = 0
    batch = args.batch

    for epoch in range(1, args.epochs + 1):
        t0 = time.time()
        order = rng.permutation(x_train.shape[0])
        total_loss = 0.0
        seen = 0
        # Decay linear ate 20% da taxa inicial.
        lr = lr0 * max(0.2, 1.0 - (epoch - 1) / max(1, args.epochs))

        for start in range(0, order.size, batch):
            sel = order[start:start + batch]
            xb = augment_batch(x_train[sel], rng, amount=args.augment)
            yb = y_train[sel]
            z1, a1, probs = forward(params, xb)

            n = xb.shape[0]
            loss = -np.log(probs[np.arange(n), yb] + 1e-9).mean()
            total_loss += float(loss) * n
            seen += n

            dlogits = probs.copy()
            dlogits[np.arange(n), yb] -= 1.0
            dlogits /= n

            dw2 = a1.T @ dlogits + args.weight_decay * params["w2"]
            db2 = dlogits.sum(axis=0)
            da1 = dlogits @ params["w2"].T
            dz1 = da1 * (z1 > 0)
            dw1 = xb.T @ dz1 + args.weight_decay * params["w1"]
            db1 = dz1.sum(axis=0)

            grads = {"w1": dw1, "b1": db1, "w2": dw2, "b2": db2}
            step += 1
            for key, grad in grads.items():
                m = moments[key] = beta1 * moments[key] + (1 - beta1) * grad
                v = velocities[key] = beta2 * velocities[key] + (1 - beta2) * (grad * grad)
                m_hat = m / (1 - beta1 ** step)
                v_hat = v / (1 - beta2 ** step)
                params[key] -= (lr * m_hat / (np.sqrt(v_hat) + eps)).astype(np.float32)

        train_acc = accuracy(params, x_train[:10000], y_train[:10000])
        print(
            f"[ml] epoch {epoch:02d}/{args.epochs} loss={total_loss / max(1, seen):.4f} "
            f"lr={lr:.5f} acc@10k={train_acc:.4f} ({time.time() - t0:.1f}s)"
        )

    test_acc = accuracy(params, x_test, y_test)
    print(f"[ml] acuracia MNIST teste: {test_acc:.4f}")

    # Avaliacao com augmentacao no teste: proxy para foto real de caderno.
    x_test_aug = augment_batch(x_test, rng, amount=1.0)
    aug_acc = accuracy(params, x_test_aug, y_test)
    print(f"[ml] acuracia MNIST teste augmentado: {aug_acc:.4f}")

    return {"params": params, "test_acc": test_acc, "aug_acc": aug_acc}


def export_onnx(params: dict[str, np.ndarray]) -> None:
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    w1 = numpy_helper.from_array(params["w1"].astype(np.float32), "w1")
    b1 = numpy_helper.from_array(params["b1"].astype(np.float32), "b1")
    w2 = numpy_helper.from_array(params["w2"].astype(np.float32), "w2")
    b2 = numpy_helper.from_array(params["b2"].astype(np.float32), "b2")

    nodes = [
        helper.make_node("MatMul", ["input", "w1"], ["mm1"]),
        helper.make_node("Add", ["mm1", "b1"], ["z1"]),
        helper.make_node("Relu", ["z1"], ["a1"]),
        helper.make_node("MatMul", ["a1", "w2"], ["mm2"]),
        helper.make_node("Add", ["mm2", "b2"], ["logits"]),
        helper.make_node("Softmax", ["logits"], ["probs"], axis=1),
    ]
    graph = helper.make_graph(
        nodes,
        "caderno_digits_mlp",
        [helper.make_tensor_value_info("input", TensorProto.FLOAT, ["batch", 784])],
        [helper.make_tensor_value_info("probs", TensorProto.FLOAT, ["batch", 10])],
        initializer=[w1, b1, w2, b2],
    )
    model = helper.make_model(
        graph,
        opset_imports=[helper.make_opsetid("", 17)],
        producer_name="caderno-chave-lab/ml",
    )
    model.ir_version = 8
    onnx.checker.check_model(model)
    MODELS.mkdir(parents=True, exist_ok=True)
    onnx.save(model, str(MODEL_PATH))
    print(f"[ml] modelo salvo em {MODEL_PATH.relative_to(ROOT)}")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=14)
    parser.add_argument("--batch", type=int, default=128)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--weight-decay", type=float, default=1e-4)
    parser.add_argument("--augment", type=float, default=0.6)
    parser.add_argument("--seed", type=int, default=20261207)
    args = parser.parse_args()

    if not (DATA / "train-images-idx3-ubyte.gz").exists():
        print("ERRO: baixe o MNIST para ml/data/ (ver ml/README.md)", file=sys.stderr)
        return 2

    result = train(args)
    export_onnx(result["params"])

    sha = sha256_file(MODEL_PATH)
    SHA_PATH.parent.mkdir(parents=True, exist_ok=True)
    SHA_PATH.write_text(f"{sha}  {MODEL_PATH.name}\n", encoding="utf-8")

    meta = {
        "name": "mnist-digits-mlp",
        "path": "public/models/mnist-digits.onnx",
        "sha256": sha,
        "size_bytes": MODEL_PATH.stat().st_size,
        "architecture": "784-128-relu-10-softmax",
        "input": "float32[batch,784] in [0,1], tinta=1, 28x28 centralizado",
        "output": "float32[batch,10] probabilidades",
        "training": {
            "dataset": "MNIST (train 60000 / test 10000)",
            "epochs": args.epochs,
            "batch": args.batch,
            "lr": args.lr,
            "weight_decay": args.weight_decay,
            "augment_probability": args.augment,
            "seed": args.seed,
        },
        "accuracy": {
            "mnist_test": round(result["test_acc"], 4),
            "mnist_test_augmented": round(result["aug_acc"], 4),
        },
        "license": "MNIST: CC BY-SA 3.0 (Yann LeCun); pesos treinados neste repo: MIT",
    }
    META_PATH.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(f"[ml] sha256={sha}")
    print(f"[ml] metadados em {META_PATH.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
