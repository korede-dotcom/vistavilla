function setupRoomCalendar({today,ranges}) {
  const options={dateFormat:'Y-m-d',disableMobile:true,minDate:today};
  const checkout=document.getElementById('checkout-date');
  checkout.setAttribute('aria-label','Check-out');
  checkout.disabled=true;
  const end=flatpickr(checkout,options);
  flatpickr('#checkin-date',{
    ...options,
    disable:[date=>{
      const day=flatpickr.formatDate(date,'Y-m-d');
      return ranges.some(([from,to])=>day>=from && (!to || day<to));
    }],
    onChange(dates,day){
      end.clear();
      checkout.disabled=!day;
      if(!day) return;
      const next=new Date(dates[0]);
      next.setDate(next.getDate()+1);
      const limit=ranges.find(([from])=>from>day);
      end.set('maxDate',limit ? limit[0] : null);
      end.set('minDate',next);
      end.jumpToDate(next);
    }
  });
}
