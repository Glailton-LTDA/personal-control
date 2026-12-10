import { test, expect } from '@playwright/test';
import { mockResponsiveApp, loginResponsive } from './helpers/responsive';

for (const width of [320, 768, 1440]) {
  test(`ended treatment retains past-dose registration at ${width}px`, async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({width,height:900});
    await mockResponsiveApp(page);
    const row={id:'period-test',name:'Tratamento de exemplo',dose:'1 comprimido',status:'active',period_ended:true,
      row_version:1,timezone:'UTC',ends_on:'2026-12-08',total_predicted:90,taken_total:83,
      today:{planned:0,taken:0,slots:[]},schedule:{mode:'interval',timezone:'UTC',duration_kind:'finite',interval_minutes:1440}};
    const slot={scheduled_at:'2026-11-23T08:00:00Z',status:'missed',record_version:0,planned_amount:'1 comprimido'};
    const writes=[];
    let recorded=false;
    await page.route('**/rest/v1/rpc/health_treatment_list',route=>route.fulfill({json:{rows:route.request().postDataJSON().p_group==='active'?[]:[{...row,taken_total:recorded?84:83}],has_more:false}}));
    await page.route('**/rest/v1/rpc/health_treatment_dashboard',route=>route.fulfill({json:{active_count:0,continuous_count:0,today:{planned:0,taken:0},next:null}}));
    await page.route('**/rest/v1/rpc/health_treatment_detail',route=>route.fulfill({json:{medication:row,schedule:row.schedule,
      stats:{total_predicted:90,taken_total:recorded?84:83,skipped_total:0,overdue:7},today:[],next:[],week:[]}}));
    await page.route('**/rest/v1/rpc/health_treatment_calendar',route=>route.fulfill({json:{days:[]}}));
    await page.route('**/rest/v1/rpc/health_treatment_history',route=>route.fulfill({json:{rows:[{...slot,status:recorded?'taken':'missed',record_version:recorded?1:0}],has_more:false}}));
    await page.route('**/rest/v1/rpc/health_dose_record',route=>{
      writes.push(route.request().postDataJSON());recorded=true;return route.fulfill({json:{row_version:1}});
    });
    await loginResponsive(page);
    await page.goto('/health/medications');
    await expect(page.getByRole('button',{name:'Tratamento de exemplo',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Encerrados',exact:true}).click();
    const card=page.locator('.health-dose-card').filter({hasText:'Tratamento de exemplo'});
    await expect(card.getByText('Período encerrado',{exact:true})).toBeVisible();
    await expect(card.locator('progress')).toHaveAttribute('value','83');
    await expect(card.getByRole('button',{name:'Encerrar',exact:true})).toHaveCount(0);
    await expect(card.getByText('Doses de hoje',{exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2);
    await card.getByRole('button',{name:'Ver tratamento',exact:true}).click();
    await page.getByRole('button',{name:'Histórico',exact:true}).click();
    await page.locator('.health-list').getByRole('button',{name:'Registrar dose tomada',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Salvar',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(()=>writes.length).toBe(1);
    expect(writes[0]).toMatchObject({p_medication_id:'period-test',p_status:'taken',p_scheduled_at:'2026-11-23T08:00:00.000Z',p_expected_version:0});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2);
  });
}
