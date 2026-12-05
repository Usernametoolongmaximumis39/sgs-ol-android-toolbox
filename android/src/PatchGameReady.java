import com.android.tools.smali.dexlib2.DexFileFactory;
import com.android.tools.smali.dexlib2.Opcode;
import com.android.tools.smali.dexlib2.builder.MutableMethodImplementation;
import com.android.tools.smali.dexlib2.builder.instruction.BuilderInstruction10x;
import com.android.tools.smali.dexlib2.builder.instruction.BuilderInstruction35c;
import com.android.tools.smali.dexlib2.builder.instruction.BuilderInstruction3rc;
import com.android.tools.smali.dexlib2.iface.DexFile;
import com.android.tools.smali.dexlib2.iface.Method;
import com.android.tools.smali.dexlib2.immutable.ImmutableMethod;
import com.android.tools.smali.dexlib2.immutable.reference.ImmutableMethodReference;
import com.android.tools.smali.dexlib2.rewriter.DexRewriter;
import com.android.tools.smali.dexlib2.rewriter.Rewriter;
import com.android.tools.smali.dexlib2.rewriter.RewriterModule;
import com.android.tools.smali.dexlib2.rewriter.Rewriters;
import com.android.tools.smali.dexlib2.writer.pool.DexPool;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

class PatchGameReady {
    public static void main(String[] args) throws Exception {
        DexFile original = DexFileFactory.loadDexFile(args[0], null);
        boolean application = args.length == 3 && args[2].equals("application");
        AtomicInteger patched = new AtomicInteger();
        DexRewriter rewriter = new DexRewriter(new RewriterModule() {
            @Override public Rewriter<Method> getMethodRewriter(Rewriters rewriters) {
                return method -> {
                    if (!method.getDefiningClass().equals(application ? "Lcom/gs/sdk/GSSDKApplication;" : "Lh5/sgs/platform/JSBridge;")
                        || !method.getName().equals(application ? "onCreate" : "notifyJsReady") || !method.getParameterTypes().isEmpty()
                        || !method.getReturnType().equals("V")) return method;
                    MutableMethodImplementation body = new MutableMethodImplementation(method.getImplementation());
                    var callback = application ? new ImmutableMethodReference("Ltools/sgsol/channel4399/StartupUpdates;", "attach", List.of("Landroid/app/Application;"), "V")
                        : new ImmutableMethodReference("Ltools/sgsol/channel4399/ToolboxBridge;", "onGameJsReady", List.of(), "V");
                    for (int i = body.getInstructions().size() - 1; i >= 0; i--) {
                        if (body.getInstructions().get(i).getOpcode() != Opcode.RETURN_VOID) continue;
                        // Replace at the existing label so all original return paths run the hook.
                        body.replaceInstruction(i, application ? new BuilderInstruction3rc(Opcode.INVOKE_STATIC_RANGE,body.getRegisterCount()-1,1,callback)
                            : new BuilderInstruction35c(Opcode.INVOKE_STATIC, 0, 0, 0, 0, 0, 0, callback));
                        body.addInstruction(i + 1, new BuilderInstruction10x(Opcode.RETURN_VOID));
                        patched.incrementAndGet();
                    }
                    return new ImmutableMethod(method.getDefiningClass(), method.getName(), method.getParameters(),
                        method.getReturnType(), method.getAccessFlags(), method.getAnnotations(), method.getHiddenApiRestrictions(), body);
                };
            }
        });
        DexPool.writeTo(args[1], rewriter.getDexFileRewriter().rewrite(original));
        if (application ? patched.get()<1 : patched.get()!=1) throw new IllegalStateException("不兼容的安卓启动回调结构。");
    }
}
