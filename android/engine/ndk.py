# Fetches only the few files of the Android NDK r27c that linking needs (about
# 2 MB instead of 700).  python android/engine/ndk.py <folder>
import sys,io,zipfile,urllib.request,os,re
U='https://dl.google.com/android/repository/android-ndk-r27c-windows.zip'; out=sys.argv[1]
class R(io.RawIOBase):
    def __init__(s):
        s.n=int(urllib.request.urlopen(urllib.request.Request(U,method='HEAD'),timeout=30).headers['Content-Length']); s.p=0; s.got=0; s.c=(0,b'')
    def seekable(s): return True
    def readable(s): return True
    def tell(s): return s.p
    def seek(s,o,w=0): s.p=o if w==0 else s.p+o if w==1 else s.n+o; return s.p
    def read(s,k=-1):
        if k<0: k=s.n-s.p
        a,b=s.c
        if not(a<=s.p and s.p+k<=a+len(b)):
            m=max(k,1<<18); e=min(s.n,s.p+m)-1
            b=urllib.request.urlopen(urllib.request.Request(U,headers={'Range':f'bytes={s.p}-{e}'}),timeout=60).read(); a=s.p; s.c=(a,b); s.got+=len(b)
        r=b[s.p-a:s.p-a+k]; s.p+=len(r); return r
    def readinto(s,b): d=s.read(len(b)); b[:len(d)]=d; return len(d)
f=R(); print('package',f.n>>20,'MB'); z=zipfile.ZipFile(f)
want=re.compile(r'(sysroot/usr/lib/(aarch64|x86_64)-linux-android/30/(crt(begin_dynamic|end_android)\.o|lib(c|m|dl|log)\.so)|lib/clang/\d+/lib/linux/(aarch64|x86_64)/libunwind\.a|lib/clang/\d+/lib/linux/libclang_rt\.builtins-(aarch64|x86_64)-android\.a)$')
for i in z.infolist():
    m=want.search(i.filename)
    if m:
        a='aarch64' if 'aarch64' in i.filename else 'x86_64'; os.makedirs(f'{out}/{a}',exist_ok=True)
        open(f'{out}/{a}/'+os.path.basename(i.filename),'wb').write(z.read(i)); print(a,os.path.basename(i.filename),i.file_size)
print('downloaded',f.got>>20,'MB')
