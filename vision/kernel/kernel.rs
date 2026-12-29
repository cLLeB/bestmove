// The one slow loop of the board reader, with SIMD: 3x3 convolution + ReLU +
// 2x2 max pooling, and the dense layer. Build: see vision/kernel/build.sh
#![no_std]
use core::arch::wasm32::*;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { unreachable() }

/// x: cin planes of (size + 2)^2 with a zero border. out: cout planes with a zero border for the next layer.
#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe fn block(x: *const f32, cin: usize, size: usize, w: *const f32, b: *const f32, cout: usize, acc: *mut f32, out: *mut f32, border: usize) {
    let p = size + 2;
    let half = size / 2;
    let q = half + 2 * border;
    for o in 0..cout {
        let bias = f32x4_splat(*b.add(o));
        let mut i = 0;
        while i < size * size { v128_store(acc.add(i).cast(), bias); i += 4; }
        for c in 0..cin {
            let k = w.add((o * cin + c) * 9);
            let k: [v128; 9] = core::array::from_fn(|i| f32x4_splat(*k.add(i)));
            let base = x.add(c * p * p);
            for y in 0..size {
                let (r0, r1, r2) = (base.add(y * p), base.add((y + 1) * p), base.add((y + 2) * p));
                let a = acc.add(y * size);
                let mut i = 0;
                while i < size {
                    let l = |r: *const f32, d: usize| v128_load(r.add(i + d).cast());
                    let mut s = v128_load(a.add(i).cast());
                    s = f32x4_add(s, f32x4_mul(l(r0, 0), k[0]));
                    s = f32x4_add(s, f32x4_mul(l(r0, 1), k[1]));
                    s = f32x4_add(s, f32x4_mul(l(r0, 2), k[2]));
                    s = f32x4_add(s, f32x4_mul(l(r1, 0), k[3]));
                    s = f32x4_add(s, f32x4_mul(l(r1, 1), k[4]));
                    s = f32x4_add(s, f32x4_mul(l(r1, 2), k[5]));
                    s = f32x4_add(s, f32x4_mul(l(r2, 0), k[6]));
                    s = f32x4_add(s, f32x4_mul(l(r2, 1), k[7]));
                    s = f32x4_add(s, f32x4_mul(l(r2, 2), k[8]));
                    v128_store(a.add(i).cast(), s);
                    i += 4;
                }
            }
        }
        let t = out.add(o * q * q);
        for y in 0..half {
            for i in 0..half {
                let a = acc.add(2 * y * size + 2 * i);
                let mut m = 0f32;
                for v in [*a, *a.add(1), *a.add(size), *a.add(size + 1)] { if v > m { m = v; } }
                *t.add((y + border) * q + i + border) = m;
            }
        }
    }
}

#[no_mangle]
#[target_feature(enable = "simd128")]
pub unsafe fn dense(x: *const f32, n: usize, w: *const f32, b: *const f32, o: usize, out: *mut f32) {
    for r in 0..o {
        let k = w.add(r * n);
        let mut s = f32x4_splat(0.0);
        let mut i = 0;
        while i + 4 <= n {
            s = f32x4_add(s, f32x4_mul(v128_load(x.add(i).cast()), v128_load(k.add(i).cast())));
            i += 4;
        }
        let mut t = f32x4_extract_lane::<0>(s) + f32x4_extract_lane::<1>(s) + f32x4_extract_lane::<2>(s) + f32x4_extract_lane::<3>(s) + *b.add(r);
        while i < n { t += *x.add(i) * *k.add(i); i += 1; }
        *out.add(r) = t;
    }
}

fn unreachable() -> ! { core::arch::wasm32::unreachable() }
