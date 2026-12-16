"""Render three original short instrumentals for the landing page with numpy, scipy and FFmpeg."""
from pathlib import Path
from subprocess import run
import numpy as np
from scipy.signal import butter,sosfilt

rate=44100
rng=np.random.default_rng(797)
def note(n):
    return 440*2**((n-69)/12)
for song,(bpm,roots,lead) in enumerate([
        (96,[41,40,38,36],[72,76,79,83,81,79,76,72]),
        (80,[38,34,41,36],[74,77,81,84,77,76,72,69]),
        (112,[33,41,38,40],[76,79,83,84,88,83,81,79])]):
    beat=60/bpm
    n=int(rate*beat*32)
    backing=np.zeros((n,2))
    delay=np.zeros_like(backing)
    def mix(at,dur,volume,voice,pan=0,echo=False):
        start=round(at*beat*rate)
        t=np.arange(int(rate*dur))/rate
        x=voice(t)*volume*np.minimum(1,(dur-t)*16)*np.minimum(1,t*720)
        stereo=x[:,None]*np.sqrt([1-pan,1+pan])
        dest=delay if echo else backing
        end=min(n,start+len(t))
        dest[start:end]+=stereo[:end-start]
    def keys(freq):
        return lambda t:(np.sin(2*np.pi*freq*t+.8*np.exp(-6*t)*np.sin(2*np.pi*freq*2*t))+.45*np.sin(2*np.pi*freq*.997*t))*(1-np.exp(-120*t))*np.exp(-2.45*t)
    def pad(freq):
        return lambda t:(np.sin(2*np.pi*freq*t)+.53*np.sin(2*np.pi*(freq+.51)*t)+.18*np.sin(2*np.pi*2*freq*t))*(1-np.exp(-4*t))*np.exp(-.86*t)
    def noise(t):
        return sosfilt(butter(2,6000,'high',fs=rate,output='sos'),rng.normal(size=len(t)))
    for bar in range(8):
        root=roots[bar%4]
        minor=root in [33,38,40]
        for k,i in enumerate([0,3 if minor else 4,7,10 if minor else 11,14]):
            mix(bar*4+.028*k,3.6*beat,.064,pad(note(root+12+i)),(-1)**k*.48)
        for j in [0,2.5]:
            mix(bar*4+j,1.4*beat,.18,lambda t:np.sin(2*np.pi*note(root-12)*t)*(1-np.exp(-19*t))*np.exp(-1.95*t))
        for k in range(4):
            if bar>0 and (song==2 or k%2==0):
                mix(bar*4+k,.4,.4,lambda t:np.sin(2*np.pi*(49*t-1.78*np.exp(-44*t)))*np.exp(-12*t))
            if bar>0 and k%2:
                mix(bar*4+k+.018,.27,.051,lambda t:rng.normal(size=len(t))*np.exp(-24*t))
            for j in [.5,.82] if song==2 else [.5]:
                mix(bar*4+k+j,.15,.041,lambda t:noise(t)*np.exp(-45*t),.36*(-1)**k)
        for j,dt in enumerate([0,.75,1.5,2.5,3] if song!=1 else [0,1,2.5]):
            pitch=lead[(bar*3+j+song)%8]
            mix(bar*4+dt,1.65,.116,keys(note(pitch)),.31*np.cos(j+bar),True)
    for j in range(1,6):
        d=int(beat*.75*rate*j)
        backing[d:]+=delay[:-d,::(-1)**j]*(.36**j)
    out=backing+delay
    out[:1800]*=np.linspace(0,1,1800)[:,None]
    out[-rate*2:]*=np.linspace(1,0,rate*2)[:,None]**1.8
    out=np.tanh(out*1.85).astype('<f4')
    run(['ffmpeg','-v','error','-y','-f','f32le','-ar',str(rate),'-ac','2','-i','-','-b:a','128k',str(Path(__file__).parents[1]/'website'/f'demo{song}.mp3')],input=out.tobytes(),check=True)
