package th.boxphone.input;
import android.app.Activity;
import android.os.Bundle;
import android.widget.EditText;
public class TestField extends Activity {
  public void onCreate(Bundle state) {
    super.onCreate(state);
    if (getIntent().hasExtra("gestureOrientation")) {
      setRequestedOrientation("landscape".equals(getIntent().getStringExtra("gestureOrientation"))
          ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
      getWindow().getDecorView().setSystemUiVisibility(5894);
      android.widget.TextView surface=new android.widget.TextView(this);
      surface.setText("READY");
      surface.setOnTouchListener(new android.view.View.OnTouchListener(){
        float x,y;long start;
        public boolean onTouch(android.view.View v,android.view.MotionEvent ev){
          if(ev.getAction()==android.view.MotionEvent.ACTION_DOWN){x=ev.getRawX();y=ev.getRawY();start=ev.getEventTime();}
          if(ev.getAction()==android.view.MotionEvent.ACTION_UP){
            float dx=ev.getRawX()-x,dy=ev.getRawY()-y;
            String kind=Math.hypot(dx,dy)>40?"swipe":ev.getEventTime()-start>=450?"long-press":"tap";
            surface.setText(kind+" "+Math.round(x)+" "+Math.round(y)+" "+Math.round(ev.getRawX())+" "+Math.round(ev.getRawY()));
          }
          return true;
        }
      });
      setContentView(surface);return;
    }
    EditText field = new EditText(this);
    field.setFocusableInTouchMode(true);
    if (getIntent().getBooleanExtra("restricted", false))
      field.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
    field.setHint("ข้อความทดสอบ");
    setContentView(field);
    field.requestFocus();
  }
}
