# The finder of people (SPEC 11.2.3) for ONNX Runtime: EfficientDet-Lite0 as MediaPipe hands it out (Apache License 2.0), written down anew with the same numbers.
#   python -I tools/room-people.py efficientdet_lite0.tflite net-find.onnx && gzip -9 -n net-find.onnx
# from https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite
# CHANGED: of its 90 answers only "person" is kept (9 numbers a place instead of 810), which also makes it quicker; the picture comes as 1 x 3 x 320 x 320, -1..1.
# Out: how sure (1 x 19206 x 1) and where (1 x 19206 x 4: dy, dx, log h, log w, in sizes of their anchors: src/client/finder.js). Needs numpy, onnx, tflite.
import tflite, numpy as np, onnx, sys
from onnx import helper as h, numpy_helper as nh, TensorProto as T
from tflite import BuiltinOperator as B, ActivationFunctionType as A, Padding as P
src,out=sys.argv[1],sys.argv[2]
b=open(src,'rb').read(); m=tflite.Model.GetRootAsModel(b,0); g=m.Subgraphs(0)
DT={0:np.float32,1:np.float16,2:np.int32}
def const(i):
    t=g.Tensors(i); d=m.Buffers(t.Buffer()).DataAsNumpy()
    return None if isinstance(d,int) or d is None or len(d)==0 else np.frombuffer(d.tobytes(),DT[t.Type()]).reshape(t.ShapeAsNumpy() if t.ShapeLength() else ())
nodes=[];inits=[];real={};n=0
def init(name,a): inits.append(nh.from_array(np.ascontiguousarray(a),name)); return name
def nm(i): return 't%d'%i
def opts(o,cls):
    x=cls(); t=o.BuiltinOptions(); x.Init(t.Bytes,t.Pos); return x
vals={}
def val(i):
    if i in vals: return vals[i]
    return const(i)
def act(a,x,y):
    if a==A.NONE: nodes.append(h.make_node('Identity',[x],[y])) if x!=y else None
    elif a==A.RELU6: nodes.append(h.make_node('Clip',[x,'zero','six'],[y]))
    elif a==A.RELU: nodes.append(h.make_node('Relu',[x],[y]))
    else: raise Exception('act %d'%a)
init('zero',np.float32(0)); init('six',np.float32(6))
def same(i,k,s,d=1):
    e=(k-1)*d+1; o=-(-i//s); p=max(0,(o-1)*s+e-i); return p//2,p-p//2
shape=lambda i:[int(v) for v in g.Tensors(i).ShapeAsNumpy()]
inp=g.Inputs(0); outs=[]
nodes.append(h.make_node('Identity',['x'],[nm(inp)]))      # NCHW in, -1..1
for k in range(g.OperatorsLength()):
    o=g.Operators(k); c=m.OperatorCodes(o.OpcodeIndex()); op=max(c.DeprecatedBuiltinCode(),c.BuiltinCode()); I=[o.Inputs(i) for i in range(o.InputsLength())]; O=o.Outputs(0)
    if op==B.DEQUANTIZE: vals[O]=val(I[0]).astype(np.float32); continue
    if op in (B.CONV_2D,B.DEPTHWISE_CONV_2D):
        dw=op==B.DEPTHWISE_CONV_2D; q=opts(o,tflite.DepthwiseConv2DOptions if dw else tflite.Conv2DOptions); w=val(I[1]); bias=val(I[2]); ih,iw=shape(I[0])[1:3]
        w=w.transpose(3,0,1,2) if dw else w.transpose(0,3,1,2); kh,kw=w.shape[2:]; s=[q.StrideH(),q.StrideW()]; assert q.DilationHFactor()==1
        if q.Padding()==P.SAME: a,b2=same(ih,kh,s[0]); c1,d=same(iw,kw,s[1])
        else: a=b2=c1=d=0
        init('w%d'%O,w); init('b%d'%O,bias); y=nm(O); f=q.FusedActivationFunction(); pre=y if f==A.NONE else y+'_'
        nodes.append(h.make_node('Conv',[nm(I[0]),'w%d'%O,'b%d'%O],[pre],kernel_shape=[kh,kw],strides=s,pads=[a,c1,b2,d],group=shape(I[0])[3] if dw else 1))
        if f!=A.NONE: act(f,pre,y)
    elif op==B.ADD:
        q=opts(o,tflite.AddOptions); f=q.FusedActivationFunction(); y=nm(O); pre=y if f==A.NONE else y+'_'; nodes.append(h.make_node('Add',[nm(I[0]),nm(I[1])],[pre]))
        if f!=A.NONE: act(f,pre,y)
    elif op==B.MAX_POOL_2D:
        q=opts(o,tflite.Pool2DOptions); ih,iw=shape(I[0])[1:3]; fh,fw,s=q.FilterHeight(),q.FilterWidth(),[q.StrideH(),q.StrideW()]
        a,b2=same(ih,fh,s[0]) if q.Padding()==P.SAME else (0,0); c1,d=same(iw,fw,s[1]) if q.Padding()==P.SAME else (0,0)
        nodes.append(h.make_node('MaxPool',[nm(I[0])],[nm(O)],kernel_shape=[fh,fw],strides=s,pads=[a,c1,b2,d]))
    elif op==B.RESIZE_NEAREST_NEIGHBOR:
        q=opts(o,tflite.ResizeNearestNeighborOptions); ih,iw=shape(I[0])[1:3]; oh,ow=shape(O)[1:3]; init('sz%d'%O,np.array([1,shape(O)[3],oh,ow],np.int64))
        nodes.append(h.make_node('Resize',[nm(I[0]),'','','sz%d'%O],[nm(O)],mode='nearest',coordinate_transformation_mode='half_pixel' if q.HalfPixelCenters() else 'asymmetric',nearest_mode='floor'))
    elif op==B.RESHAPE:
        s=shape(O); nodes.append(h.make_node('Transpose',[nm(I[0])],[nm(O)+'t'],perm=[0,2,3,1])); init('sh%d'%O,np.array([1,-1,s[-1]],np.int64)); nodes.append(h.make_node('Reshape',[nm(O)+'t','sh%d'%O],[nm(O)]))
    elif op==B.CONCATENATION: nodes.append(h.make_node('Concat',[nm(i) for i in I],[nm(O)],axis=1))
    elif op==B.LOGISTIC: nodes.append(h.make_node('Sigmoid',[nm(I[0])],[nm(O)]))
    else: raise Exception('op %d'%op)
# only the person answer: the last step of each class head gives 9 x 90 numbers; class 0 is a person
cls,box=g.Outputs(0),g.Outputs(1)
by={o:nd for nd in nodes for o in nd.output}; ini={i.name:i for i in inits}
def up(x):
    nd=by[x]
    if nd.op_type in('Sigmoid','Concat'): [up(i) for i in nd.input]
    elif nd.op_type=='Reshape':
        ini[nd.input[1]].CopyFrom(nh.from_array(np.array([1,-1,1],np.int64),nd.input[1])); up(nd.input[0])
    elif nd.op_type=='Transpose': up(nd.input[0])
    elif nd.op_type=='Identity': up(nd.input[0])
    elif nd.op_type=='Conv':
        for j in (1,2):
            a=nh.to_array(ini[nd.input[j]]); pick=np.arange(9)*90; ini[nd.input[j]].CopyFrom(nh.from_array(np.ascontiguousarray(a[pick]),nd.input[j]))
    else: raise Exception(nd.op_type)
up(nm(cls))

# the weights as half numbers, like in the original file (half the bytes); the runtime makes them whole once, when it starts
half=[]; keep=[]
for i in inits:
    a=nh.to_array(i)
    if a.dtype==np.float32 and a.size>16: keep.append(nh.from_array(a.astype(np.float16),i.name+'h')); half.append(h.make_node('Cast',[i.name+'h'],[i.name],to=T.FLOAT))
    else: keep.append(i)
inits=keep; nodes=half+nodes
G=h.make_graph(nodes,'people',[h.make_tensor_value_info('x',T.FLOAT,[1,3,320,320])],[h.make_tensor_value_info(nm(cls),T.FLOAT,[1,19206,1]),h.make_tensor_value_info(nm(box),T.FLOAT,[1,19206,4])],inits)
M=h.make_model(G,opset_imports=[h.make_opsetid('',17)]); M.ir_version=9; onnx.checker.check_model(M); onnx.save(M,out)
import os; print(os.path.getsize(out), len(nodes),'nodes', nm(cls), nm(box))
