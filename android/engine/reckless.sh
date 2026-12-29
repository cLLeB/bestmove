# Builds Reckless as a normal Android program, linked to the phone's own system
# library. (A musl build runs from a shell but is stopped inside an app, which
# is allowed fewer system calls.)
#
#   python android/engine/ndk.py <ndk folder>
#   rustup target add aarch64-linux-android
#   bash android/engine/reckless.sh <Reckless 0.9.0 source> <ndk folder>
#
# The result is target/aarch64-linux-android/release/reckless in that source.
set -e
SRC=$1; A=${3:-aarch64}; N=$2/$A
export RUSTFLAGS="-C linker=rust-lld -C linker-flavor=ld.lld -L $N -C link-arg=$N/crtbegin_dynamic.o -C link-arg=$N/crtend_android.o -C link-arg=$N/libclang_rt.builtins-$A-android.a -C link-arg=--dynamic-linker=/system/bin/linker64 -C link-arg=-zmax-page-size=16384 -C link-arg=--hash-style=gnu --remap-path-prefix=${USERPROFILE:-$HOME}=/build"
cd "$SRC" && cargo build --release --no-default-features --target $A-linux-android
