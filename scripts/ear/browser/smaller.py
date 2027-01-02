"""
Smaller files of the networks, for a browser to fetch. What is made smaller is how the weights are written down, or how the network reckons as well:

    half   each weight in two bytes; they are made whole when the file is opened, and the network reckons as before
    byte   each weight in one byte and a scale for each row, made whole likewise
    fp16   it reckons in halves too (only a graphics card with shader-f16 gains by it)
    int8   it multiplies in whole numbers of eight bits

    uv run --no-project --python 3.11 --with onnx==1.24.0 --with onnxruntime==1.23.2 --with sympy==1.14.0 python scripts/ear/browser/smaller.py MODELS OUT half

MODELS is where models.py put its files. What goes in and comes out is the same for all. Prints each file's line for src/lib/hear/models.ts; what each costs in
accuracy is in docs/song-pipeline.md, "In the browser".
"""
import hashlib
import os
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

LEAST = 256  # numbers; fewer aren't worth a step


def stored(m, kind):
    """The same network, its large tables of weights written smaller and made whole by steps that onnxruntime takes once, on opening."""
    g, nodes, kept = m.graph, [], []

    def small(name, t):
        """The tables that take the place of one, and the steps that make it again; None for one that stays."""
        if t.data_type != TensorProto.FLOAT:
            return None
        x = numpy_helper.to_array(t)
        if x.size < LEAST or not np.abs(x).max() <= 65504:
            return None
        if kind == 'half':
            g.initializer.append(numpy_helper.from_array(x.astype(np.float16), f'{name}_half'))
            return [helper.make_node('Cast', [f'{name}_half'], [name], name=f'{name}_whole', to=TensorProto.FLOAT)]
        if x.ndim < 2:
            return None
        rows = tuple(range(1, x.ndim)) if x.ndim > 2 else 0  # a convolution's filters; a matrix's columns, as it is multiplied from the right
        scale = np.maximum(np.abs(x).max(rows, keepdims=True) / 127, 1e-12).astype(np.float32)
        g.initializer.append(numpy_helper.from_array(np.round(x / scale).clip(-127, 127).astype(np.int8), f'{name}_byte'))
        g.initializer.append(numpy_helper.from_array(scale, f'{name}_scale'))
        return [helper.make_node('Cast', [f'{name}_byte'], [f'{name}_float'], name=f'{name}_cast', to=TensorProto.FLOAT), helper.make_node('Mul', [f'{name}_float', f'{name}_scale'], [name], name=f'{name}_whole')]

    for t in list(g.initializer):
        made = small(t.name, t)
        if made:
            g.initializer.remove(t)
            nodes += made
    for n in g.node:
        made = small(n.output[0], n.attribute[0].t) if n.op_type == 'Constant' and n.attribute[0].name == 'value' else None
        if made:
            nodes += made
        else:
            kept.append(n)
    del g.node[:]
    g.node.extend(nodes + kept)
    onnx.checker.check_model(m)
    return m


def main(models, out, kind):
    os.makedirs(out, exist_ok=True)
    for name in ('btc', 'two', 'beats_small0', 'notes'):
        to = f'{out}/{name}.{kind}.onnx'
        m = onnx.load(f'{models}/{name}.onnx')
        if kind in ('half', 'byte'):
            onnx.save(stored(m, kind), to)
        elif kind == 'fp16':
            from onnxruntime.transformers.float16 import convert_float_to_float16
            onnx.save(convert_float_to_float16(m, keep_io_types=True, min_positive_val=6e-8, max_finite_val=65504.0), to)
        else:
            from onnxruntime.quantization import QuantType, quantize_dynamic
            quantize_dynamic(f'{models}/{name}.onnx', to, per_channel=True, weight_type=QuantType.QInt8, op_types_to_quantize=['MatMul', 'Gemm'])
        b = open(to, 'rb').read()
        print(f"    {name}: {{ file: '{name}.{kind}.onnx', bytes: {len(b)}, sha256: '{hashlib.sha256(b).hexdigest()}' }},")


if __name__ == '__main__':
    main(*sys.argv[1:4])
