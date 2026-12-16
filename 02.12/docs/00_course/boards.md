# Обзор проекта

```mermaid
flowchart LR
  Need["У малого бизнеса есть товар и задача продвижения"] --> Brief["Владелец передаёт бриф"]
  Brief --> Plan["Агент собирает стратегию и календарь"]
  Brief --> Cost["Приложение рассчитывает порог окупаемости"]
  Plan --> Decision["Владелец выбирает первое действие"]
  Cost --> Decision
  Decision --> Export["Дата и скачиваемый план"]
```

| Тема | Материал |
|---|---|
| Видение и проверка проблемы | [Сегмент, JTBD и ценность](../01_product_discovery/product_vision.md) |
| Рынок | [Альтернативы и масштаб](../01_product_discovery/competitor_analysis.md) |
| Клиентский путь | [Карта точек контакта и трудностей](../02_user_research/customer_journey_map.md) |
| План реализации | [Дорожная карта](../03_product_strategy/roadmap.md) |
| Работа над MVP | [Границы](../04_mvp_and_backlog/mvp_scope.md), [бэклог](../04_mvp_and_backlog/product_backlog.md), [RICE](../04_mvp_and_backlog/prioritization_rice.md) |
| Роль ИИ | [Контур обработки и качества](../06_ai_product/ai_solution_concept.md) |
| Метрики | [Воронка и панель](../07_analytics/kpi_dashboard.md), [правила измерения](../07_analytics/product_metrics.md) |

Для показа конкретного заказа откройте [реальный бриф и расчёт мастерской «Обожгусь»](../course/dec02-case.md).
