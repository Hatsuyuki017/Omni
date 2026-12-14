"""Run with 'omni run --project Demo --name Baseline -- python agent/examples/demo.py'."""
import time

import omni


def train():
    # A deterministic scalar fit to demonstrate progress and metrics without a GPU.
    weight = 0.0
    for _ in omni.track(range(30)):
        time.sleep(2)
        weight += 0.1 * (3.0 - weight)
        loss = (weight - 3.0) ** 2
        omni.log(loss=loss, weight=weight)
        print(f"loss={loss:.6f}")


if __name__ == "__main__":
    train()
