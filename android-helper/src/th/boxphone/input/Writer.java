package th.boxphone.input;
import android.app.Instrumentation;
import android.os.Bundle;
import android.util.Base64;
import android.view.accessibility.AccessibilityNodeInfo;
import java.nio.charset.StandardCharsets;
public class Writer extends Instrumentation {
  private Bundle args;
  public void onCreate(Bundle arguments) { super.onCreate(arguments); args=arguments; start(); }
  public void onStart() {
    Bundle result=new Bundle();
    try {
      String text=new String(Base64.decode(args.getString("payload"), Base64.DEFAULT), StandardCharsets.UTF_8);
      android.app.UiAutomation automation = getUiAutomation();
      AccessibilityNodeInfo field = null;
      long deadline = android.os.SystemClock.uptimeMillis() + 2000;
      do {
        AccessibilityNodeInfo root = automation.getRootInActiveWindow();
        field = root == null ? null : root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (field != null) break;
        android.os.SystemClock.sleep(100);
      } while (android.os.SystemClock.uptimeMillis() < deadline);
      if(field==null || !field.isEditable() || field.isPassword()) throw new IllegalStateException();
      String original=field.getText()==null || (android.os.Build.VERSION.SDK_INT>=26 && field.isShowingHintText())?"":field.getText().toString();
      int a=field.getTextSelectionStart(), b=field.getTextSelectionEnd();
      if(a<0 || b<0 || Math.max(a,b)>original.length()) a=b=original.length();
      String expected=original.substring(0,Math.min(a,b))+text+original.substring(Math.max(a,b));
      Bundle input=new Bundle();
      input.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,expected);
      if(!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,input)) throw new IllegalStateException();
      android.os.SystemClock.sleep(180);
      result.putString("boxResult",field.refresh() && expected.contentEquals(field.getText()==null?"":field.getText())?"verified":"unknown");
    } catch(RuntimeException e) { result.putString("boxResult","unavailable"); }
    finish(0,result);
  }
}
