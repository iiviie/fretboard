from pybind11.setup_helpers import Pybind11Extension, build_ext
from setuptools import setup

setup(
    ext_modules=[
        Pybind11Extension(
            "_signalsmith",
            ["src/signalsmith_ext.cpp"],
            include_dirs=["vendor"],
            cxx_std=17,
            extra_compile_args=["-O3"],  # portable: no -march, so the wheel runs on any machine of that arch
        )
    ],
    cmdclass={"build_ext": build_ext},
)
