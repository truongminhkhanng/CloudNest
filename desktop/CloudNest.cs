using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

partial class CloudNest : Form {
    const string StartupKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    readonly string baseRoot = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"), "CloudNest Unified");
    readonly string engine = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "cloudnest-engine.exe");
    readonly TextBox repo = new TextBox(), activity = new TextBox();
    readonly ComboBox letter = new ComboBox();
    readonly CheckBox startup = new CheckBox();
    readonly FlowLayoutPanel controls = new FlowLayoutPanel();
    readonly Label saved = new Label();
    readonly Timer timer = new Timer();
    bool loading = true, busy;
    string lastStatus = "";
    class Settings { public string Repo {get;set;} public string Branch {get;set;} public string Letter {get;set;} public long ID {get;set;} public bool Legacy {get;set;} }
    Settings Config() { return ReadSettings(root); }
    Settings ReadSettings(string folder) {
        string path = Path.Combine(folder,"repo.json");
        return File.Exists(path) ? new JavaScriptSerializer().Deserialize<Settings>(File.ReadAllText(path)) : null;
    }
    public CloudNest() {
        Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Text="CloudNest Drive"; StartPosition=FormStartPosition.CenterScreen; ClientSize=new Size(760,480);
        Font=new Font("Segoe UI",10); MinimumSize=new Size(620,450); BackColor=SystemColors.Window; ForeColor=SystemColors.WindowText;
        var layout = new TableLayoutPanel { Dock=DockStyle.Fill, Padding=new Padding(24,16,24,16), ColumnCount=2, RowCount=9 };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize)); layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
        Controls.Add(layout);
        InstallMountSelector(layout);
        saved.AutoSize=true; saved.Padding=new Padding(0,3,0,10); layout.Controls.Add(saved,0,1); layout.SetColumnSpan(saved,2);
        AddBranchFields(layout);
        var mountField=new TableLayoutPanel{AutoSize=true,ColumnCount=1,RowCount=2,Dock=DockStyle.Top,Margin=Padding.Empty};
        letter.AccessibleName="Ký tự ổ";
        letter.AccessibleDescription="Ký tự ổ chỉ chọn vị trí trong Explorer. Repo và nhánh quyết định tệp hiển thị.";
        letter.Dock=DockStyle.Top;
        mountField.Controls.Add(letter,0,0);
        var mountHint=new Label{Text=letter.AccessibleDescription,AutoSize=true};
        mountField.Controls.Add(mountHint,0,1);
        mountField.SizeChanged+=delegate{mountHint.MaximumSize=new Size(Math.Max(1,mountField.ClientSize.Width-8),0);};
        AddField(layout,"Ký tự ổ",mountField,4);
        letter.DropDownStyle=ComboBoxStyle.DropDownList;
        letter.DropDown+=delegate{RefreshLetters(letter.Text);};
        InstallScanEvents();
        startup.Text="Bật ổ khi đăng nhập Windows";startup.AutoSize=true;
        startup.CheckedChanged+=delegate {if(!loading && Config()!=null)TryStartup();};layout.Controls.Add(startup,1,5);
        controls.Dock=DockStyle.Fill;controls.AutoSize=true;layout.Controls.Add(controls,0,6);layout.SetColumnSpan(controls,2);
        ButtonFor("Gắn ổ đã chọn",async delegate {
            Settings current=Config();
            string chosen=letter.Text;
            if(chosen==""){MessageBox.Show("Hãy chọn một ký tự ổ còn trống.");return;}
            bool sameBranch=current!=null && String.Equals(current.Repo,Normalize(repo.Text),StringComparison.OrdinalIgnoreCase) && current.Branch==SelectedName();
            if(!sameBranch && (scanned=="" || branch.SelectedItem==null)){MessageBox.Show("Hãy kết nối GitHub rồi chọn nhánh dữ liệu.");return;}
            if(!sameBranch || chosen!=current.Letter){
                if(SessionActive()){MessageBox.Show("Chờ đồng bộ xong, bấm Tắt ổ, rồi bấm Gắn ổ đã chọn để áp dụng thay đổi.");return;}
                if(!await Run("connect",Normalize(repo.Text)+"\n"+SelectedName()+"\n"+chosen+"\n"))return;
            }
            ReloadMounts(mountId);
            TryStartup();
            await Run("start",null);
            ShowConfig(Config());
        });
        ButtonFor("Tắt ổ",async delegate {if(Config()==null)return;await Run("stop",null);RefreshLetters(letter.Text);ShowConfig(Config());});
        ButtonFor("Mở trong Explorer",delegate {
            var current=Config();if(!Mounted(current)){MessageBox.Show("Hãy gắn ổ rồi mở lại trong Explorer.");return;}
            Process.Start("explorer.exe",current.Letter+@"\");
        });
        ButtonFor("Xử lý xung đột",async delegate {
            if(Config()==null)return;
            if(MessageBox.Show("Hãy sao chép tệp cần giữ từ ổ ra thư mục khác, rồi tắt ổ. CloudNest sẽ lưu riêng hàng chờ hiện tại và dùng danh mục trên GitHub cho lần bật tiếp theo. Tiếp tục?","Khôi phục từ GitHub",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
            await Run("recover",null);
        });
        var label=new Label {Text="Hoạt động đồng bộ",AutoSize=true,Padding=new Padding(0,6,0,0)};
        layout.Controls.Add(label,0,7);layout.SetColumnSpan(label,2);
        activity.AccessibleName=label.Text; activity.Dock=DockStyle.Fill;activity.ReadOnly=true;activity.Multiline=true;activity.ScrollBars=ScrollBars.Vertical;
        layout.Controls.Add(activity,0,8);layout.SetColumnSpan(activity,2);layout.RowStyles.Clear();
        for(int i=0;i<8;i++)layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));layout.RowStyles.Add(new RowStyle(SizeType.Percent,100));
        SelectFirstSavedMount();
        timer.Interval=1800;timer.Tick+=delegate {Poll();};timer.Start();loading=false;Poll();
    }
    bool SessionActive(){
        try{using(File.Open(Path.Combine(root,"instance.lock"),FileMode.Open,FileAccess.Read,FileShare.ReadWrite)){}}
        catch(IOException e){return (e.HResult & 0xffff)==32;}
        catch(UnauthorizedAccessException){return false;}
        return false;
    }
    bool Mounted(Settings s){
        if(s==null || !SessionActive())return false;
        try{return new DriveInfo(s.Letter).DriveFormat.EndsWith("PCNAS",StringComparison.OrdinalIgnoreCase);}
        catch(IOException){return false;}
        catch(UnauthorizedAccessException){return false;}
    }
    void RefreshLetters(string preferred){
        var used=Directory.GetLogicalDrives();
        var reserved=ReservedLetters();
        Settings s=Config();
        bool mounted=Mounted(s);
        letter.Items.Clear();
        for(char l='D';l<='Z';l++){
            string name=l+":";
            if(!reserved.Contains(name) && (Array.IndexOf(used,name+@"\")<0 || (mounted && name==s.Letter)))letter.Items.Add(name);
        }
        letter.SelectedItem=preferred;
    }
    void ShowConfig(Settings s){saved.Text=s==null?"Kết nối kho riêng để mở tệp trong File Explorer.":(Mounted(s)?"Đang gắn ":"Đã lưu ")+s.Letter+"  ·  "+s.Repo+"  /  "+s.Branch;}
    void AddField(TableLayoutPanel p,string name,Control c,int row){p.Controls.Add(new Label{Text=name,AutoSize=true,Anchor=AnchorStyles.Left},0,row);c.Dock=DockStyle.Top;p.Controls.Add(c,1,row);}
    void ButtonFor(string title,Action click){var b=new Button{Text=title,AutoSize=true,AutoSizeMode=AutoSizeMode.GrowAndShrink};b.Click+=delegate{click();};controls.Controls.Add(b);}
    void TryStartup(){
        try{using(var k=Registry.CurrentUser.CreateSubKey(StartupKey)){if(startup.Checked)k.SetValue(StartupName,"\""+Application.ExecutablePath+"\" --autostart"+(mountId==""?"":" "+mountId));else k.DeleteValue(StartupName,false);}}
        catch(Exception ex){MessageBox.Show(ex.Message,"Tự khởi động");}
    }
    void Poll(){try{string p=Path.Combine(root,"status.txt");if(!busy && File.Exists(Path.Combine(root,"repo.json")) && File.Exists(p)){string s=File.ReadAllText(p);if(s!=lastStatus){lastStatus=s;activity.Text=s.Trim();ShowConfig(Config());}}}catch(IOException){}}
    async Task<bool> Run(string verb,string input){
        if(busy)return false;busy=true;controls.Enabled=false;SetBranchEnabled(false);activity.Text=verb=="connect"?"Đang xác nhận quyền truy cập repo…":"Đang thực hiện…";
        try{
            var result=await InvokeEngine(verb,input);
            activity.Text=result.Item1==0?(verb=="connect"?"Đã kết nối.":result.Item2.Trim()):result.Item3.Trim();
            return result.Item1==0;
        }catch(Exception e){activity.Text=e.Message;return false;}finally{controls.Enabled=true;busy=false;SetBranchEnabled(true);}
    }
    Task<Tuple<int,string,string>> InvokeEngine(string verb,string input){
        string id=mountId;
        return Task.Run(async delegate{
                if(!File.Exists(engine))throw new FileNotFoundException("Thiếu thành phần ổ đĩa. Hãy mở CloudNest-Windows.exe hoặc giải nén toàn bộ gói Windows.");
                var psi=new ProcessStartInfo(engine,verb){UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
                psi.EnvironmentVariables["CLOUDNEST_MOUNT_ID"]=id;
                using(var p=Process.Start(psi)){
                    var stdout=p.StandardOutput.ReadToEndAsync();var stderr=p.StandardError.ReadToEndAsync();
                    if(input!=null){byte[] bytes=Encoding.UTF8.GetBytes(input);p.StandardInput.BaseStream.Write(bytes,0,bytes.Length);}
                    p.StandardInput.Close();await Task.WhenAll(stdout,stderr);p.WaitForExit();return Tuple.Create(p.ExitCode,stdout.Result,stderr.Result);
                }
            });
    }
    [STAThread] static void Main(string[] args){
        if(args.Length>0 && args[0]=="--autostart"){
            Guid parsed;
            if(args.Length>2 || (args.Length==2 && !Guid.TryParseExact(args[1],"N",out parsed)))return;
            var psi=new ProcessStartInfo(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"cloudnest-engine.exe"),"start"){UseShellExecute=false,CreateNoWindow=true};
            psi.EnvironmentVariables["CLOUDNEST_MOUNT_ID"]=args.Length==2?args[1].ToLowerInvariant():"";
            using(var proc=Process.Start(psi)){proc.WaitForExit();}
            return;
        }
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        try{using(var ui=new CloudNest()){if(args.Length==1 && args[0]=="--check-ui")return;Application.Run(ui);}}
        catch(Exception ex){if(args.Length>0)throw;MessageBox.Show(ex.Message,"CloudNest Drive");}
    }
}
