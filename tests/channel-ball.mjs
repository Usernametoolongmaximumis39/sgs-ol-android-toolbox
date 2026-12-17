import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'channel-ball-'));
const files = [fileURLToPath(new URL('../android/src/ChannelBall.java', import.meta.url))];
function source(name, body) {
  const file = join(dir, name.replaceAll('.', '/') + '.java');
  mkdirSync(dirname(file), { recursive:true });
  writeFileSync(file, 'package ' + name.slice(0,name.lastIndexOf('.')) + ';\n' + body);
  files.push(file);
}
try {
  source('android.os.Build', 'public class Build { public static class VERSION { public static int SDK_INT=35; } }');
  source('android.content.res.Resources', 'public class Resources { public static class NotFoundException extends RuntimeException {} public Resources getDisplayMetrics(){return this;} public int widthPixels=1080; public float density=2; public String getResourceEntryName(int id){return "sdk_float_ball";} }');
  source('android.view.View', `public class View {
    public static final int VISIBLE=0, GONE=8;
    int visibility; public int id=-1;
    public int getWidth(){return 80;} public int getHeight(){return 80;}
    public int getId(){return id;} public void getLocationOnScreen(int[] xy){}
    public android.content.res.Resources getResources(){return new android.content.res.Resources();}
    public int getVisibility(){return visibility;}
    public void setVisibility(int v){visibility=v;}
  }`);
  source('android.view.ViewGroup', `public class ViewGroup extends View {
    public View[] children;
    public int getChildCount(){return children.length;}
    public View getChildAt(int i){return children[i];}
  }`);
  source('android.view.inspector.WindowInspector', `public class WindowInspector {
    public static android.view.View[] roots;
    public static android.view.View[] getGlobalWindowViews(){return roots;}
  }`);
  source('android.app.Activity', 'public class Activity { public Activity getWindow(){return this;} public android.view.View getDecorView(){return android.view.inspector.WindowInspector.roots[0];} }');
  source('tools.sgsol.channel4399.ToolboxBridge','class ToolboxBridge { static android.app.Activity currentActivity() throws ReflectiveOperationException {return new android.app.Activity();} }');
  source('com.xiaomi.gamecenter.sdk.ui.mifloat.floatwindow.MiFloatView','public class MiFloatView extends android.view.View {}');
  source('cn.uc.gamesdk.floater.view.SdkFloatButton','public class SdkFloatButton { public static class d extends android.view.View {} }');
  source('tools.sgsol.channel4399.ChannelBallTest', `
    import android.view.*;
    import android.view.inspector.WindowInspector;
    import com.xiaomi.gamecenter.sdk.ui.mifloat.floatwindow.MiFloatView;
    import cn.uc.gamesdk.floater.view.SdkFloatButton;
    public class ChannelBallTest {
      public static void main(String[] args){
        View mi=new MiFloatView(), uc=new SdkFloatButton.d(), ordinary=new View(), gone=new MiFloatView();
        gone.setVisibility(8);
        View obfuscated=new View(); obfuscated.id=42;
        assert ChannelBall.candidate("com.vivo.example.FloatBallView","",80,80,1000,1080,2);
        assert !ChannelBall.candidate("com.example.FloatBallView","",80,80,400,1080,2);
        assert !ChannelBall.candidate("com.example.LoginDialog","float_ball",80,80,0,1080,2);
        assert !ChannelBall.candidate("com.example.FloatBallView","",600,600,0,1080,2);
        assert !ChannelBall.candidate("com.example.FloatingActionButton","",80,80,0,1080,2);
        ViewGroup group=new ViewGroup();
        group.children=new View[]{mi,ordinary,gone,obfuscated};
        WindowInspector.roots=new View[]{group,uc};
        ChannelBall.apply(true);
        assert obfuscated.getVisibility()==8;
        assert mi.getVisibility()==8 && uc.getVisibility()==8 && ordinary.getVisibility()==0;
        mi.setVisibility(0);
        ChannelBall.apply(true);
        assert mi.getVisibility()==8;
        uc.setVisibility(4);
        ChannelBall.apply(false);
        assert obfuscated.getVisibility()==0;
        assert mi.getVisibility()==0 && uc.getVisibility()==4 && gone.getVisibility()==8;
        android.os.Build.VERSION.SDK_INT=28;
        ChannelBall.apply(true);
        assert mi.getVisibility()==8 && ordinary.getVisibility()==0;
        ChannelBall.apply(false);
        assert mi.getVisibility()==0;
      }
    }`);
  execFileSync('javac', ['-d',dir,...files],{stdio:'inherit'});
  execFileSync('java',['-ea','-cp',dir,'tools.sgsol.channel4399.ChannelBallTest'],{stdio:'inherit'});
  console.log('channel ball tests passed');
} finally {
  rmSync(dir,{recursive:true,force:true});
}
