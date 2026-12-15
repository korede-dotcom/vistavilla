(async () => {
  const canvas = document.getElementById('booking-trend');
  const select = document.getElementById('trend-type');
  let chart;
  try {
    const result = await window.portalResponseJSON(await fetch('/portal/dashboard/monthly-bookings'));
    const render = () => {
      const weekly = select.value === 'weekly', count = select.value === 'count';
      const rows = weekly ? result.weeklyData : result.monthlyData;
      chart?.destroy();
      chart = null;
      canvas.textContent = rows.length ? '' : 'No successful bookings for this period.';
      if (!rows.length) return;
      const dates = rows.map(item=>new Date(weekly ? item.week : item.month).toLocaleDateString('en-GB',
        {day:weekly?'numeric':undefined,month:'short',year:'2-digit',timeZone:'Africa/Lagos'}));
      const format = (value,notation) => (count?'':'₦') + value.toLocaleString('en-NG',{notation,maximumFractionDigits:2});
      chart = new ApexCharts(canvas,{
        chart:{type:weekly?'area':'bar',height:285,fontFamily:'inherit',foreColor:getComputedStyle(canvas).color,toolbar:{show:true}},
        series:[{name:count?'Bookings':'Booking amount',data:rows.map(r=>count?Number(r.count):Number(r.totalAmount)/100)}],
        colors:['#14977e'],grid:{borderColor:'#879aa436',strokeDashArray:4},
        dataLabels:{enabled:false},stroke:{curve:'straight',width:weekly?3:0},
        plotOptions:{bar:{borderRadius:5,columnWidth:'56%'}},
        xaxis:{categories:dates,tickAmount:canvas.clientWidth<480?3:7},
        yaxis:{min:0,labels:{formatter:v=>format(v,'compact')}},
        tooltip:{y:{formatter:v=>format(v,'standard')}}
      });
      chart.render();
    };
    select.onchange = render;
    render();
  } catch {
    canvas.textContent = 'Booking trends are unavailable. Reload to retry.';
  }
})();
