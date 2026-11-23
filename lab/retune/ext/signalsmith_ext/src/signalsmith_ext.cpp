// Minimal offline binding of Signalsmith Stretch 1.4.0 (MIT) for the Retune lab, exposing what
// python-stretch 0.3.1 doesn't: formant factor / compensation / base frequency, and a frequency map.
// One call shifts a whole mono buffer with SignalsmithStretch::exact(), so the output has the input's length
// and timeline. Deterministic (fixed seed).

#include <pybind11/numpy.h>
#include <pybind11/pybind11.h>

#include <algorithm>
#include <stdexcept>
#include <vector>

#include "signalsmith-stretch.h"

namespace py = pybind11;
using Stretch = signalsmith::stretch::SignalsmithStretch<float>;

py::array_t<float> shift(py::array_t<float, py::array::c_style | py::array::forcecast> x, double sr, double semitones,
                         int block, int interval, double tonality_hz, double formant_factor, bool formant_compensate,
                         double formant_base_hz, py::object map_in_hz, py::object map_out_hz, long seed) {
    if (x.ndim() != 1) throw std::invalid_argument("x must be 1-D (mono)");
    if (sr <= 0) throw std::invalid_argument("sr must be > 0");
    const int n = int(x.shape(0));

    std::vector<double> min_, mout;
    if (!map_in_hz.is_none()) {
        auto a = py::array_t<double, py::array::c_style | py::array::forcecast>(map_in_hz);
        auto b = py::array_t<double, py::array::c_style | py::array::forcecast>(map_out_hz);
        if (a.ndim() != 1 || b.ndim() != 1 || a.shape(0) != b.shape(0) || a.shape(0) < 2)
            throw std::invalid_argument("map_in_hz / map_out_hz: two 1-D arrays of the same length >= 2");
        for (py::ssize_t i = 0; i < a.shape(0); ++i) {
            min_.push_back(a.at(i) / sr);  // the library works in cycles per sample
            mout.push_back(b.at(i) / sr);
            if (i > 0 && (min_[i] <= min_[i - 1] || mout[i] < mout[i - 1]))
                throw std::invalid_argument("frequency map must be increasing");
        }
    }

    std::vector<float> in(x.data(), x.data() + n), out(n, 0.0f);
    {
        py::gil_scoped_release release;
        Stretch st(seed);
        if (block > 0) {
            st.configure(1, block, interval > 0 ? interval : block / 4);
        } else {
            st.presetDefault(1, float(sr));
        }
        st.setTransposeSemitones(float(semitones), float(tonality_hz / sr));
        if (!min_.empty()) {
            // piecewise-linear map; outside the table, keep the end segments' ratio
            st.setFreqMap([min_, mout](float f) -> float {
                const size_t m = min_.size();
                if (f <= min_[0]) return float(f * (mout[0] / min_[0]));
                if (f >= min_[m - 1]) return float(f * (mout[m - 1] / min_[m - 1]));
                size_t j = size_t(std::upper_bound(min_.begin(), min_.end(), double(f)) - min_.begin());
                double t = (f - min_[j - 1]) / (min_[j] - min_[j - 1]);
                return float(mout[j - 1] + t * (mout[j] - mout[j - 1]));
            });
        }
        st.setFormantFactor(float(formant_factor), formant_compensate);
        st.setFormantBase(float(formant_base_hz / sr));
        std::vector<float *> ip{in.data()}, op{out.data()};
        bool ok = st.exact(ip.data(), n, op.data(), n);
        if (!ok) std::fill(out.begin(), out.end(), 0.0f);  // shorter than the stretcher's seek length
    }
    py::array_t<float> y(n);
    std::copy(out.begin(), out.end(), y.mutable_data());
    return y;
}

py::dict latency(double sr, int block, int interval) {
    Stretch st(0);
    if (block > 0) st.configure(1, block, interval > 0 ? interval : block / 4);
    else st.presetDefault(1, float(sr));
    py::dict d;
    d["input"] = st.inputLatency();
    d["output"] = st.outputLatency();
    d["block"] = st.blockSamples();
    d["interval"] = st.intervalSamples();
    return d;
}

PYBIND11_MODULE(_signalsmith, m) {
    m.doc() = "Signalsmith Stretch 1.4.0 (MIT), offline mono pitch shift with formant and frequency-map controls";
    m.def("shift", &shift, py::arg("x"), py::arg("sr"), py::arg("semitones"), py::arg("block") = 0,
          py::arg("interval") = 0, py::arg("tonality_hz") = 0.0, py::arg("formant_factor") = 1.0,
          py::arg("formant_compensate") = false, py::arg("formant_base_hz") = 0.0, py::arg("map_in_hz") = py::none(),
          py::arg("map_out_hz") = py::none(), py::arg("seed") = 0,
          "Shift x (mono float32) by `semitones`; same length out. block=0 uses presetDefault (120 ms / 30 ms).\n"
          "formant_compensate=True keeps the spectral envelope in place; formant_factor then moves it by that ratio.\n"
          "map_in_hz/map_out_hz: optional increasing frequency map (replaces the plain transpose).");
    m.def("latency", &latency, py::arg("sr"), py::arg("block") = 0, py::arg("interval") = 0);
}
