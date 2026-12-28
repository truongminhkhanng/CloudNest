using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Threading.Tasks;

partial class CloudNest {
    class BranchItem {
        public string Name {get;set;}
        public Revision Commit {get;set;}
        public override string ToString(){return Name;}
    }
    class Revision { public string SHA {get;set;} }
    class BranchList { public string Default {get;set;} public BranchItem[] Branches {get;set;} }
    readonly ComboBox branch=new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList};
    readonly Button scan=new Button{Text="Quét nhánh",AutoSize=true}, create=new Button{Text="Tạo nhánh…",AutoSize=true};
    readonly Label branchNote=new Label{AutoSize=true};
    readonly Dictionary<string,string> catalogKinds=new Dictionary<string,string>();
    string scanned="";
    int selectionVersion;
    string SelectedName(){var item=branch.SelectedItem as BranchItem;return item==null?"":item.Name;}
    static bool TryBranchLink(string input,out string owner,out string name){
        owner=name="";
        Uri uri;
        if(!Uri.TryCreate(input.Trim(),UriKind.Absolute,out uri) || uri.Scheme!="https" ||
           uri.Host!="github.com" || !uri.IsDefaultPort || uri.UserInfo!="" || uri.Query!="" || uri.Fragment!="")return false;
        var parts=uri.AbsolutePath.Trim('/').Split('/');
        if(parts.Length<4 || parts[2]!="tree")return false;
        owner=parts[0]+"/"+parts[1];
        name=Uri.UnescapeDataString(String.Join("/",parts,3,parts.Length-3));
        return name!="";
    }
    string Normalize(string s){
        string owner,name;
        if(TryBranchLink(s,out owner,out name))return owner;
        s=s.Trim();
        const string prefix="https://github.com/";
        if(s.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))s=s.Substring(prefix.Length);
        s=s.TrimEnd('/');return s.EndsWith(".git",StringComparison.Ordinal)?s.Substring(0,s.Length-4):s;
    }
    TableLayoutPanel WithButton(Control field,Button button){
        var panel=new TableLayoutPanel{AutoSize=true,ColumnCount=2,RowCount=1,Dock=DockStyle.Top,Margin=Padding.Empty};
        panel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));panel.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        field.Dock=DockStyle.Fill;panel.Controls.Add(field,0,0);panel.Controls.Add(button,1,0);return panel;
    }
    void AddBranchFields(TableLayoutPanel layout){
        repo.AccessibleName="Repo hoặc liên kết nhánh";
        branch.AccessibleName="Nhánh dữ liệu";
        AddField(layout,"Repo hoặc liên kết nhánh",WithButton(repo,scan),2);
        var panel=WithButton(branch,create);panel.RowCount=2;panel.Controls.Add(branchNote,0,1);panel.SetColumnSpan(branchNote,2);
        AddField(layout,"Nhánh dữ liệu",panel,3);
    }
    void SetBranchEnabled(bool enabled){
        mounts.Enabled=addMount.Enabled=startup.Enabled=enabled;
        removeMount.Enabled=enabled && (mounts.SelectedItem as MountChoice)!=null && ((MountChoice)mounts.SelectedItem).Config!=null;
        letter.Enabled=enabled;
        repo.Enabled=enabled;
        scan.Enabled=enabled && Normalize(repo.Text)!="";
        scan.Text=scanned==""?"Kết nối GitHub":"Quét lại nhánh";
        branch.Enabled=enabled && scanned!="" && branch.Items.Count>0;
        create.Enabled=enabled && scanned==Normalize(repo.Text) && branch.SelectedItem!=null;
    }
    void InstallScanEvents(){
        SetBranchEnabled(true);
        repo.TextChanged+=delegate{
            selectionVersion++;scanned="";branch.Items.Clear();branchNote.Text="Chọn Kết nối GitHub để xem các nhánh.";SetBranchEnabled(true);
        };
        repo.KeyDown+=async delegate(object sender,KeyEventArgs e){if(e.KeyCode==Keys.Enter){e.SuppressKeyPress=true;await ScanBranches("");}};
        scan.Click+=async delegate{await ScanBranches("");};
        create.Click+=async delegate{await CreateBranch();};
        branch.SelectedIndexChanged+=async delegate{if(!busy)SetBranchEnabled(true);await InspectSelection();};
        Shown+=async delegate{if(Normalize(repo.Text)!="")await ScanBranches("",true);};
    }
    async Task<string> BranchRequest(string verb,string owner,string source,string name){
        var json=new JavaScriptSerializer().Serialize(new {Repo=owner,Source=source,Name=name});
        var result=await InvokeEngine(verb,json);
        if(result.Item1!=0)throw new InvalidOperationException(result.Item3.Trim());
        return result.Item2;
    }
    async Task InspectSelection(){
        int version=++selectionVersion;
        var item=branch.SelectedItem as BranchItem;
        if(item==null || item.Commit==null)return;
        branchNote.Text="Đang kiểm tra danh mục…";
        try{
            string kind;
            if(!catalogKinds.TryGetValue(item.Commit.SHA,out kind)){
                var value=await BranchRequest("branch-kind",scanned,item.Commit.SHA,"");
                if(version!=selectionVersion || IsDisposed)return;
                kind=new JavaScriptSerializer().Deserialize<string>(value);
                catalogKinds[item.Commit.SHA]=kind;
            }
            branchNote.Text=kind=="legacy"?"NAS cũ · Mở trực tiếp các thư mục trên nhánh này.":kind=="cloudnest"?"CloudNest · Có danh mục dùng chung với web.":"Nhánh này chưa có danh mục ổ đĩa.";
        }catch(Exception ex){if(!IsDisposed && version==selectionVersion)branchNote.Text=ex.Message;}
    }
    async Task ScanBranches(string preferred,bool savedSessionOnly=false){
        if(busy)return;string owner=Normalize(repo.Text);
        if(owner==""){branchNote.Text="Nhập owner/repo hoặc URL GitHub.";return;}
        string linkedOwner,linkedName;
        bool fromLink=TryBranchLink(repo.Text,out linkedOwner,out linkedName) && preferred=="";
        if(fromLink)preferred=linkedName;
        else if(preferred=="")preferred=SelectedName();
        var config=Config();if(preferred=="" && config!=null && String.Equals(config.Repo,owner,StringComparison.OrdinalIgnoreCase))preferred=config.Branch;
        bool useSaved=savedSessionOnly || scanned==owner;
        busy=true;SetBranchEnabled(false);controls.Enabled=false;
        branchNote.Text=useSaved?"Đang quét nhánh…":"Đang kết nối GitHub. Hãy đăng nhập nếu được yêu cầu.";
        selectionVersion++;
        try{
            var json=await BranchRequest(useSaved?"branches-saved":"branches",owner,"","");
            var list=new JavaScriptSerializer{MaxJsonLength=int.MaxValue}.Deserialize<BranchList>(json);
            scanned=owner;catalogKinds.Clear();branch.Items.Clear();
            int desired=-1,defaultIndex=0;
            foreach(var item in list.Branches){
                int i=branch.Items.Add(item);
                if(item.Name==preferred)desired=i;
                if(item.Name==list.Default)defaultIndex=i;
            }
            if(preferred!="" && desired<0 && branch.Items.Count>0){
                branch.SelectedIndex=-1;
                branchNote.Text="Không tìm thấy nhánh “"+preferred+"”. Hãy quét lại hoặc chọn nhánh khác.";
            }else if(branch.Items.Count>0)branch.SelectedIndex=desired>=0?desired:defaultIndex;
            else branchNote.Text="Repo chưa có nhánh. Hãy tạo commit đầu tiên trên GitHub rồi quét lại.";
        }catch(Exception ex){scanned="";branch.Items.Clear();
            if(config!=null && String.Equals(config.Repo,owner,StringComparison.OrdinalIgnoreCase)){branch.Items.Add(new BranchItem{Name=config.Branch});branch.SelectedIndex=0;}
            branchNote.Text=ex.Message+"\r\nChọn Kết nối GitHub để thử lại.";}
        finally{busy=false;SetBranchEnabled(true);controls.Enabled=true;}
    }
    async Task CreateBranch(){
        if(busy || SelectedName()=="")return;
        string source=SelectedName(),owner=scanned,name;
        using(var f=new Form{Text="Tạo nhánh GitHub",StartPosition=FormStartPosition.CenterParent,ClientSize=new Size(450,145),Font=Font,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false}){
            var hint=new Label{Text="Tạo từ "+owner+"  /  "+source,AutoEllipsis=true,Left=14,Top=12,Width=424};
            var label=new Label{Text="Tên nhánh mới",AutoSize=true,Left=14,Top=40};
            var input=new TextBox{AccessibleName=label.Text,Left=14,Top=63,Width=420};
            var ok=new Button{Text="Tạo nhánh",Enabled=false,DialogResult=DialogResult.OK,AutoSize=true,Left=235,Top=101};
            var cancel=new Button{Text="Hủy",DialogResult=DialogResult.Cancel,AutoSize=true,Left=335,Top=101};
            input.TextChanged+=delegate{ok.Enabled=!String.IsNullOrWhiteSpace(input.Text);};
            f.Controls.AddRange(new Control[]{hint,label,input,ok,cancel});f.AcceptButton=ok;f.CancelButton=cancel;f.ActiveControl=input;
            if(f.ShowDialog(this)!=DialogResult.OK)return;name=input.Text.Trim();
        }
        if(name==""){branchNote.Text="Nhập tên nhánh mới.";return;}
        busy=true;SetBranchEnabled(false);controls.Enabled=false;bool created=false;
        try{await BranchRequest("create-branch",owner,source,name);created=true;}
        catch(Exception ex){MessageBox.Show(this,ex.Message,"Tạo nhánh");}
        finally{busy=false;SetBranchEnabled(true);controls.Enabled=true;}
        if(created)await ScanBranches(name);
    }
}
