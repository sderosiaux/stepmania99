// Phase-continuous analog voices driven by performance curves. The tables hold
// phase-registered partials of three analog instruments, octave band-limited.
// Each ensemble has a single pitch centre, drift for each oscillator pair and
// two non-linear, topology-preserving state variable filters. Oversample 2x.
#include <algorithm>
#include <cmath>
constexpr double rate = 88200., tau = 6.283185307179586;
inline float soft(float x) {
    const float a = x * x;
    return x * (27.f + a) / (27.f + 9.f * a);
}
struct Pole {
    float b = 0, l = 0;
    inline float tick(float v, float g, float k) {
        const float y = (b + g * (v - l)) / (1 + g * (g + k));
        const float z = l + g * y;
        b = 2 * y - b;
        l = 2 * z - l;
        return z;
    }
};
struct Wave {
    double phase, rot, swim, rate1, rate2;
    float det, pan, gain;
    inline float lookup(const float *t, int j, float a) { return t[j] + a * (t[(j + 1) & 1023] - t[j]); }
};
extern "C" void reeds(int len, float *ctrl, float *tables, float *out, int mode, double init) {
    Wave osc[11];
    const float dets[] = {0, -1.65, 1.52, -4.7, 4.95, -10.9, 11.4, -18.9, 18.2, -7.4, 7.5};
    const float pans[] = {0, .33, -.37, -.62, .65, .89, -.88, -.91, .92, -.44, .42};
    const float levels[] = {1.38, 1, 1, .87, .86, .68, .695, .40, .405, .66, .68};
    for (int j = 0; j < 11; j++) {
        auto &o = osc[j];
        o.phase = fmod(init * 2.43 + j * 1.6345 + j * j * .73, 1.);
        o.rot = .375 * init + 1.853 * j;
        o.swim = (2.911 * j + init);
        o.rate1 = (.144 + .0143 * j) * tau / rate;
        o.rate2 = (.358 + .0371 * j) * tau / rate;
        o.det = dets[j];
        o.pan = pans[j];
        o.gain = levels[j];
    }
    Pole low[2], round[2];
    float drive = mode == 0 ? .65f : .57f;
    for (int n = 0; n < len; n++) {
        float *a = ctrl + 6 * n;
        float pitch = a[0], env = a[1], hz = a[2], spread = a[3], color = a[4], res = a[5];
        float g = std::tan(float(tau / 2 / rate) * hz), g2 = std::min(1.37f, g * 1.89f);
        float octave = std::clamp(std::log2(pitch / 122.f), 0.f, 4.99f);
        int band = int(octave);
        float alpha = octave - band;
        for (int sub = 0; sub < 2; sub++) {
            float l = 0, r = 0;
            int voices = mode == 0 ? 11 : 7;
            for (int j = 0; j < voices; j++) {
                auto &o = osc[j];
                if (!(n & 31) && !sub) {
                    o.rot += 64 * o.rate1;
                    o.swim += 64 * o.rate2;
                    o.det = dets[j] + std::sin(o.rot) * (j ? 1.43f : .57f) + std::sin(o.swim) * .685f;
                    o.pan = pans[j] + .062 * std::sin(o.rot + o.swim);
                }
                const float mul = j >= 9 ? .5f : 1.f;
                o.phase += pitch * mul * (1 + spread * o.det * .000577623) / rate;
                if (o.phase >= 1)
                    o.phase -= 1;
                const double p = o.phase * 1024;
                const int i = (int)p;
                const float frac = p - i;
                int other = (j == 5 || j == 6 || j >= 9 || mode == 1) ? 2 : 1;
                int first = (j == 0 && mode == 1) ? 2 : 0;
                float mix = std::clamp(color + (float)(.081 * std::sin(o.rot * 1.822)), 0.f, 1.f);
                auto sample = [&](int slot) {
                    auto t = tables + (slot * 6 + band) * 1024;
                    float u = o.lookup(t, i, frac);
                    return u + alpha * (o.lookup(t + 1024, i, frac) - u);
                };
                float x = o.gain * ((1 - mix) * sample(first) + mix * sample(other));
                float v = o.pan * .71f;
                l += x * (1 - v);
                r += x * (1 + v);
            }
            for (int ch = 0; ch < 2; ch++) {
                float a = soft((ch ? r : l) * drive * .37f);
                float y = low[ch].tick(a, g, res);
                float z = round[ch].tick(soft(y * 1.12f), g2, 1.55f);
                out[n * 2 + ch] += .5f * env * (.77f * z + .23f * y);
            }
        }
    }
}
