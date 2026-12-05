using System;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class DevicePicker:Form {
    readonly ListBox list=new ListBox();readonly TextBox port=new TextBox(),status=new TextBox();
    readonly Button scan=new Button(),ok=new Button();bool scanning;
    internal Acquisition.Device Selected{get{return (Acquisition.Device)list.SelectedItem;}}
    internal DevicePicker(){
        Text="从 ADB 拉取三国杀OL 原包";StartPosition=FormStartPosition.CenterParent;Font=new Font("Microsoft YaHei UI",10);
        ClientSize=new Size(600,365);FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;MinimizeBox=false;
        Controls.Add(new Label{Left=16,Top=12,Width=568,Height=50,Text="打开模拟器的 ADB 调试，或用 USB 连接手机并在手机上授权。只读取所选游戏的安装包。"});
        Controls.Add(new Label{Left=16,Top=69,Width=170,Text="自定义本机端口（可选）"});port.SetBounds(184,66,95,30);port.MaxLength=5;Controls.Add(port);
        scan.Text="重新匹配";scan.SetBounds(300,64,106,31);scan.Click+=(s,e)=>Search();Controls.Add(scan);
        list.SetBounds(16,109,568,125);list.HorizontalScrollbar=true;list.SelectedIndexChanged+=(s,e)=>ok.Enabled=!scanning&&list.SelectedItem!=null;Controls.Add(list);
        status.SetBounds(16,242,568,64);status.Multiline=true;status.ReadOnly=true;status.ScrollBars=ScrollBars.Vertical;Controls.Add(status);
        ok.Text="拉取选中原包";ok.SetBounds(450,318,134,32);ok.Enabled=false;ok.DialogResult=DialogResult.OK;Controls.Add(ok);AcceptButton=ok;
        Shown+=(s,e)=>Search();
    }
    async void Search(){
        if(scanning)return;int p=0;if(port.Text.Trim()!=""&&(!int.TryParse(port.Text.Trim(),out p)||p<=0||p>65535)){status.Text="请输入 1 至 65535 的本机端口。";return;}
        scanning=true;scan.Enabled=ok.Enabled=false;list.Items.Clear();status.Text="正在匹配已授权设备和本机模拟器…";
        try{var notes=new System.Collections.Generic.List<string>();var found=await Task.Run(()=>Acquisition.Discover(p,notes.Add));
            if(IsDisposed)return;foreach(var d in found)list.Items.Add(d);if(list.Items.Count>0)list.SelectedIndex=0;
            status.Text=(found.Count==0?"未找到原包。请确认已安装游戏、已开启调试，再点「重新匹配」。":"请选择设备和游戏渠道。")+"\r\n"+String.Join("\r\n",notes);
        }catch(Exception e){if(!IsDisposed)status.Text=e.Message;}
        finally{scanning=false;if(!IsDisposed){scan.Enabled=true;ok.Enabled=list.SelectedItem!=null;}}
    }
}
