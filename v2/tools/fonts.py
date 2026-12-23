import sys,os
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont as inst
from fontTools import subset
src,outdir=sys.argv[1:3]
u=list(range(0x20,0x7f))+list(range(0xa0,0x100))+[0x131,0x152,0x153,0x2013,0x2014,0x2018,0x2019,0x201c,0x201d,0x2022,0x2026,0x2032,0x2033,0x20ac,0x2212,0x2190,0x2191,0x2192,0x2193,0x2122]
def make(limits,name,fam,uni):
    f=inst(TTFont(src),limits)
    for r in list(f['name'].names):
        if r.nameID in (1,4,16): r.string=fam
    o=subset.Options(); o.flavor='woff2'; o.layout_features=['kern','tnum','mark','ccmp']; o.hinting=False; o.name_IDs=[0,1,2,4,13,14]
    s=subset.Subsetter(o); s.populate(unicodes=uni); s.subset(f); f.flavor='woff2'; p=os.path.join(outdir,name); f.save(p); print(name,os.path.getsize(p))
make({'wdth':76,'wght':(400,600,800)},'prism-ui.woff2','Prism UI',u)
make({'wdth':106,'wght':720},'prism-title.woff2','Prism Title',list(range(0x20,0x7f))+[0xd7,0x2013,0x2019,0x2026])
