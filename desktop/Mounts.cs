using System;
using System.Collections.Generic;
using System.IO;
using System.Windows.Forms;
using Microsoft.Win32;

partial class CloudNest {
    readonly ComboBox mounts=new ComboBox {DropDownStyle=ComboBoxStyle.DropDownList, AccessibleName="Ổ NAS"};
    readonly Button addMount=new Button {Text="Thêm ổ", AutoSize=true};
    readonly Button removeMount=new Button {Text="Gỡ ổ", AutoSize=true};
    bool fillingMounts;
    string mountId="";
    string root {get{return MountRoot(mountId);}}
    string StartupName {get{return mountId==""?"CloudNest Unified":"CloudNest Unified "+mountId;}}
    string MountRoot(string id){return id==""?baseRoot:Path.Combine(baseRoot,"mounts",id);}

    class MountChoice {
        public string Id;
        public Settings Config;
        public override string ToString(){
            return Config==null?"Ổ mới":Config.Letter+"   "+Config.Repo+"  /  "+Config.Branch;
        }
    }
    IEnumerable<MountChoice> SavedMounts(){
        var first=ReadSettings(baseRoot);
        if(first!=null)yield return new MountChoice {Id="", Config=first};
        string dir=Path.Combine(baseRoot,"mounts");
        if(!Directory.Exists(dir))yield break;
        foreach(string folder in Directory.GetDirectories(dir)){
            string id=Path.GetFileName(folder);
            Guid parsed;
            if(!Guid.TryParseExact(id,"N",out parsed))continue;
            var c=ReadSettings(folder);
            if(c!=null)yield return new MountChoice {Id=id,Config=c};
        }
    }
    HashSet<string> ReservedLetters(){
        var reserved=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach(var item in SavedMounts()){
            if(item.Id!=mountId && item.Config!=null)reserved.Add(item.Config.Letter);
        }
        return reserved;
    }
    void InstallMountSelector(TableLayoutPanel layout){
        var selector=WithButton(mounts,addMount);
        selector.ColumnCount=3;
        selector.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        selector.Controls.Add(removeMount,2,0);
        AddField(layout,"Ổ NAS",selector,0);
        removeMount.Click+=async delegate{
            var choice=mounts.SelectedItem as MountChoice;
            var current=choice==null?null:choice.Config;
            if(busy || current==null)return;
            if(SessionActive()){
                MessageBox.Show(this,"Chọn Tắt ổ, chờ đồng bộ kết thúc rồi gỡ ổ.","Ổ đang chạy");
                return;
            }
            if(!ConfirmRemoval(current))return;
            if(!await Run("forget",new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(current)))return;
            SelectFirstSavedMount();
            activity.Text="Đã gỡ ổ "+current.Letter+" "+current.Repo+" / "+current.Branch+".";
        };
        mounts.SelectedIndexChanged+=delegate{
            var item=mounts.SelectedItem as MountChoice;
            if(!fillingMounts && item!=null && !busy)LoadMount(item.Id);
        };
        addMount.Click+=delegate{
            string id=ReadSettings(baseRoot)==null?"":Guid.NewGuid().ToString("N");
            ReloadMounts(id);
            LoadMount(id);
            repo.Focus();
        };
    }
    bool ConfirmRemoval(Settings current){
        using(var dialog=new Form{Text="Gỡ ổ NAS?",StartPosition=FormStartPosition.CenterParent,FormBorderStyle=FormBorderStyle.FixedDialog,MinimizeBox=false,MaximizeBox=false,Font=Font,AutoSize=true,AutoSizeMode=AutoSizeMode.GrowAndShrink}){
            var panel=new FlowLayoutPanel{AutoSize=true,FlowDirection=FlowDirection.TopDown,WrapContents=false,Padding=new Padding(16)};
            var description=new Label{Text="Gỡ ổ "+current.Letter+" "+current.Repo+" / "+current.Branch+" khỏi máy này? Bạn có thể gắn lại để mở các tệp trên GitHub.",AutoSize=true,MaximumSize=new System.Drawing.Size(420,0)};
            var buttons=new FlowLayoutPanel{AutoSize=true};
            var keep=new Button{Text="Giữ ổ",DialogResult=DialogResult.Cancel,AutoSize=true};
            var remove=new Button{Text="Gỡ ổ",DialogResult=DialogResult.OK,AutoSize=true};
            buttons.Controls.AddRange(new Control[]{keep,remove});
            panel.Controls.AddRange(new Control[]{description,buttons});dialog.Controls.Add(panel);
            dialog.AcceptButton=keep;dialog.CancelButton=keep;dialog.ActiveControl=keep;
            return dialog.ShowDialog(this)==DialogResult.OK;
        }
    }
    void SelectFirstSavedMount(){
        string next="";
        foreach(var item in SavedMounts()){next=item.Id;break;}
        ReloadMounts(next);
        LoadMount(next);
    }
    void ReloadMounts(string selected){
        fillingMounts=true;
        try{
            mounts.Items.Clear();
            int index=-1;
            foreach(var item in SavedMounts()){
                int position=mounts.Items.Add(item);
                if(item.Id==selected)index=position;
            }
            if(index<0)index=mounts.Items.Add(new MountChoice{Id=selected});
            mounts.SelectedIndex=index;
        }finally{fillingMounts=false;}
    }
    void LoadMount(string id){
        loading=true;
        try{
            mountId=id;
            var c=Config();
            selectionVersion++;scanned="";catalogKinds.Clear();branch.Items.Clear();
            repo.Text=c==null?"":c.Repo;
            if(c!=null){branch.Items.Add(new BranchItem{Name=c.Branch});branch.SelectedIndex=0;}
            branchNote.Text=c==null?"Chọn kho và nhánh cho ổ mới.":"Đang dùng nhánh đã lưu.";
            RefreshLetters(c==null?"U:":c.Letter);
            if(c==null && letter.SelectedIndex<0 && letter.Items.Count>0)letter.SelectedIndex=0;
            using(var key=Registry.CurrentUser.OpenSubKey(StartupKey)){
                startup.Checked=c==null || (key!=null && key.GetValue(StartupName)!=null);
            }
            activity.Clear();lastStatus="";ShowConfig(c);SetBranchEnabled(true);Poll();
        }finally{loading=false;}
    }
}
