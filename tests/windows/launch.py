# launch.py <exe> <profile folder> <port>: starts the app on a hidden desktop and waits for it to end
import ctypes, sys, os, subprocess
from ctypes import wintypes as w
u=ctypes.WinDLL('user32',use_last_error=True); k=ctypes.WinDLL('kernel32',use_last_error=True)
u.CreateDesktopW.restype=w.HANDLE
u.CreateDesktopW.argtypes=[w.LPCWSTR,w.LPCWSTR,ctypes.c_void_p,w.DWORD,w.DWORD,ctypes.c_void_p]
h=u.CreateDesktopW('BestmoveTest',None,None,0,0x10000000,None)
if not h: sys.exit('CreateDesktop failed %d'%ctypes.get_last_error())
class SI(ctypes.Structure):
    _fields_=[('cb',w.DWORD),('r',w.LPWSTR),('desk',w.LPWSTR),('title',w.LPWSTR)]+[(n,w.DWORD) for n in ('x','y','xs','ys','xc','yc','fa','fl')]+[('show',w.WORD),('cb2',w.WORD),('r2',ctypes.c_void_p),('i',w.HANDLE),('o',w.HANDLE),('e',w.HANDLE)]
class PI(ctypes.Structure): _fields_=[('p',w.HANDLE),('t',w.HANDLE),('pid',w.DWORD),('tid',w.DWORD)]
exe,prof,port=sys.argv[1:4]
os.environ['WEBVIEW2_USER_DATA_FOLDER']=prof
os.environ['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']=f'--remote-debugging-port={port} --mute-audio --disable-features=CalculateNativeWinOcclusion'
si=SI(); si.cb=ctypes.sizeof(si); si.desk='WinSta0\\BestmoveTest'; pi=PI()
cmd=ctypes.create_unicode_buffer(subprocess.list2cmdline([exe]+sys.argv[4:]))
k.CreateProcessW.argtypes=[w.LPCWSTR,w.LPWSTR,ctypes.c_void_p,ctypes.c_void_p,w.BOOL,w.DWORD,ctypes.c_void_p,w.LPCWSTR,ctypes.c_void_p,ctypes.c_void_p]
if not k.CreateProcessW(exe,cmd,None,None,False,0,None,None,ctypes.byref(si),ctypes.byref(pi)): sys.exit('CreateProcess failed %d'%ctypes.get_last_error())
print('pid',pi.pid,flush=True)
k.WaitForSingleObject.argtypes=[w.HANDLE,w.DWORD]; k.WaitForSingleObject(pi.p,0xFFFFFFFF)
